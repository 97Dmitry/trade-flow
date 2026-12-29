import { createServer, type IncomingMessage } from "node:http";
import { once } from "node:events";
import { isDeepStrictEqual } from "node:util";
import { Pool } from "pg";
import { jwtVerify, SignJWT } from "jose";
import { channels, kafkaAdmin, kafkaProducer, type BrokerAccess } from "./client";
import { groupLag, partitionVector, pendingRecords } from "./positions";
import {
  preserve,
  identifier,
  reasons,
  redrivePlan,
  type Stream,
  type FailedRecord,
  type Reason,
} from "./quarantine";
import { log, metrics } from "../../telemetry";

export interface ControlAccess {
  url: string;
  auth: BrokerAccess;
  secret: string;
  statusSecret?: string;
}
type Owner = "analytics" | "search";
type Payload = {
  positions: { topic: string; partition: number; offset: string; end: string }[];
  topic: string;
  partition: number;
  offset: string;
  key: string | null;
  value: string | null;
  headers: [string, string | null][];
  reason: Reason;
  caseId: string;
  eventId: string;
  event: unknown;
};
const keyOf = (secret: string) => new TextEncoder().encode(secret);
const audience = "projection-control";
const maxBody = 12 * 1024 * 1024;

function pool(connectionString: string, role: string) {
  if (new URL(connectionString).username !== `tf_${role}`) throw Error("Wrong control role");

  const db = new Pool({
    connectionString,
    max: 3,
    statement_timeout: 4000,
    connectionTimeoutMillis: 2000,
  });

  db.on("error", () => log.warn({ code: "CONTROL_DB_UNAVAILABLE" }));

  return db;
}

async function body(req: IncomingMessage): Promise<Payload> {
  const buffers: Buffer[] = [];
  let size = 0;

  for await (const chunk of req) {
    if ((size += chunk.length) > maxBody) throw Error("Request too large");
    buffers.push(chunk);
  }

  return JSON.parse(Buffer.concat(buffers).toString());
}

function bytes(value: string | null) {
  if (value === null) return null;
  if (typeof value !== "string") throw Error("Not base64");

  const decoded = Buffer.from(value, "base64");
  if (decoded.toString("base64") !== value) throw Error("Invalid base64");

  return decoded;
}

// Только этот адаптер ядра имеет роль для записи карантина. Проекция передаёт
// исходную запись, получает подтверждение после durable INSERT и ack указателя.
class Controls {
  readonly db: Pool;
  readonly admin;
  readonly sender;
  readonly streams: Stream[];
  readonly names: string[];

  constructor(
    private queue: Pool,
    readonly access: ControlAccess,
  ) {
    const { url, auth, secret } = access;
    if (!["analytics", "search"].includes(auth.username) || secret.length < 32)
      throw Error("Invalid projection");
    this.db = pool(url, auth.username);
    this.admin = kafkaAdmin(auth);
    this.sender = kafkaProducer(auth);
    this.streams =
      auth.username === "analytics" ? ["auctions", "settlements"] : ["search-documents"];
    this.names = this.streams.flatMap((s) => [channels(s).topic, channels(s).recovery]);
  }

  // Обработчик подтверждает только успешно применённый префикс текущего poll.
  // Повтор после обрыва между записью и commit не уменьшает границу.
  async progress(group: string, { positions }: Payload) {
    if (!Array.isArray(positions) || !positions.length || positions.length > 256)
      throw Error("INVALID_PROGRESS");

    const { rows } = await this.db.query(
      `
        SELECT topic, topic_id, partition_no, applied_until::text
        FROM projection_progress
        WHERE group_name = $1
      `,
      [group],
    );

    // Самостоятельный потребитель без импорта не может стать активным поколением.
    if (!rows.length) {
      const run = await this.db.query("SELECT 1 FROM projection_runs WHERE group_name = $1", [
        group,
      ]);
      if (run.rowCount) throw Error("PROJECTION_NOT_READY");

      return;
    }

    const seen = new Set();

    for (const p of positions) {
      const key = `${p.topic}:${p.partition}`;
      const prior = rows.find((r) => r.topic === p.topic && r.partition_no === p.partition);
      if (
        !prior ||
        seen.has(key) ||
        !this.names.includes(p.topic) ||
        ![p.offset, p.end].every((v) => typeof v === "string" && /^(0|[1-9]\d{0,18})$/.test(v)) ||
        BigInt(p.end) <= BigInt(p.offset)
      )
        throw Error("INVALID_PROGRESS");
      seen.add(key);

      if (BigInt(p.offset) > BigInt(prior.applied_until)) {
        // Kafka может не выдавать служебные номера. Разрыв допустим только при
        // чтении от доступной позиции, уже покрытой предыдущим эффектом.
        const vector = await partitionVector(this.admin, [p.topic]);
        const next = (await groupLag(this.admin, group, vector)).find(
          (v) => v.partition === p.partition,
        );
        if (
          !next ||
          next.id !== prior.topic_id ||
          next.committed === null ||
          BigInt(next.committed) < BigInt(next.first) ||
          BigInt(next.committed) > BigInt(prior.applied_until) ||
          BigInt(p.end) > BigInt(next.offset)
        )
          throw Error("UNPROVEN_PROGRESS");
      }
    }

    // Не менять доказательство между последней проверкой и выводом A.
    // Общая блокировка не сериализует обработчиков между собой.
    const db = await this.db.connect();

    try {
      await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock_shared(hashtext($1), 3)", [
        this.access.auth.username,
      ]);
      const result = await db.query(
        `
          UPDATE projection_progress AS proof
          SET applied_until = greatest(proof.applied_until, p."end")
          FROM jsonb_to_recordset($2) AS p(topic text, partition integer, "end" bigint)
          WHERE proof.group_name = $1 AND proof.topic = p.topic AND proof.partition_no = p.partition
            AND EXISTS (
              SELECT 1 FROM projection_runs WHERE group_name = $1 AND state <> 'failed'
            )
        `,
        [group, JSON.stringify(positions)],
      );
      if (result.rowCount !== positions.length) throw Error("PROJECTION_NOT_READY");
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }

  // Только для адресата: проверяем разрешение до INSERT в ClickHouse.
  // Если ack Kafka опередил фиксацию sent_at, читатель повторит без commit.
  async authorize(group: string, data: Payload) {
    if (this.access.auth.username !== "analytics" || !identifier.test(data.caseId))
      throw Error("WRONG_TARGET");

    const {
      rows: [incident],
    } = await this.db.query(
      `
        SELECT *
        FROM quarantine_cases
        WHERE case_id = $1 AND group_name = $2 AND consumer = 'analytics'
          AND sent_at IS NOT NULL AND replaced_by IS NULL
      `,
      [data.caseId, group],
    );
    if (!incident) throw Error("WRONG_TARGET");

    const {
      rows: [expected],
    } = await this.queue.query("SELECT payload FROM integration_events WHERE event_id = $1", [
      incident.event_id,
    ]);
    const { preview, event } = redrivePlan({ ...incident, ...expected });
    if (preview.destination !== data.topic || !isDeepStrictEqual(event, data.event))
      throw Error("WRONG_TARGET");
  }

  async apply(group: string, data: Payload) {
    if (!identifier.test(data.caseId) || !identifier.test(data.eventId))
      throw Error("Invalid identity");

    const r = await this.db.query(
      `
        UPDATE quarantine_cases
        SET applied_at = COALESCE(applied_at, clock_timestamp())
        WHERE case_id = $1
          AND event_id = $2
          AND group_name = $3
          AND dlq_at IS NOT NULL
          AND replaced_by IS NULL
          AND (consumer <> 'analytics' OR sent_at IS NOT NULL)
      `,
      [data.caseId, data.eventId, group],
    );
    if (r.rowCount !== 1) throw Error("Missing incident");
  }

  async store(group: string, p: Payload) {
    const stream = this.streams.find(
      (s) => channels(s).topic === p.topic || channels(s).recovery === p.topic,
    );
    if (
      !stream ||
      !/^(0|[1-9]\d{0,18})$/.test(p.offset) ||
      !Number.isInteger(p.partition) ||
      !reasons.includes(p.reason)
    )
      throw Error("Invalid source");

    const { id } =
      (await partitionVector(this.admin, [p.topic])).find((x) => x.partition === p.partition) ?? {};
    if (!id) throw Error("Invalid partition");

    const record: FailedRecord = {
      key: bytes(p.key),
      value: bytes(p.value),
      offset: BigInt(p.offset),
      partition: p.partition,
      topic: p.topic,
      headerEntries: p.headers.map(([k, v]) => [bytes(k)!, bytes(v)]),
    };
    let eventId: string | null = null;

    try {
      const parsed = JSON.parse(record.value?.toString() ?? "");
      if (typeof parsed?.eventId === "string" && identifier.test(parsed.eventId))
        eventId = parsed.eventId;
    } catch {
      /* Сохраняем и неизвестный формат. */
    }

    const { caseId, announced, reason } = await preserve(
      this.db,
      group,
      stream,
      id,
      record,
      p.reason,
      eventId,
    );
    if (announced) return;

    const value = JSON.stringify({
      caseId,
      group,
      topicId: id,
      topic: p.topic,
      partition: p.partition,
      offset: p.offset,
      reason,
    });
    const receipt = await this.sender.send({
      messages: [
        { topic: channels(stream).dlq, key: Buffer.from(caseId), value: Buffer.from(value) },
      ],
    });
    if (!receipt.offsets?.length) throw Error("DLQ failure");
    await this.db.query(
      "UPDATE quarantine_cases SET dlq_at = clock_timestamp() WHERE case_id = $1",
      [caseId],
    );
    metrics.quarantine.inc({ consumer: this.access.auth.username, reason });
  }

  async status(group: string, gate = false) {
    if (group === "tf.local.search.active") {
      const active = await this.db.query(
        `
          SELECT group_name, ARRAY(
            SELECT r.generation
            FROM projection_runs r
            WHERE r.consumer = 'search'
              AND r.state = 'retained'
              AND NOT EXISTS (
                SELECT 1 FROM quarantine_cases q
                WHERE q.group_name = r.group_name
                  AND q.reconciled_at IS NULL AND q.replaced_by IS NULL
              )
          ) AS retained
          FROM projection_runs
          WHERE consumer = 'search'
            AND state = 'active'
            AND NOT EXISTS (
              SELECT 1
              FROM search_switches
              WHERE phase <> 'committed'
            )
        `,
      );
      if (active.rows.length !== 1) throw Error("SEARCH_NOT_READY");
      group = active.rows[0].group_name;
      if (gate) return { generation: group.split(".").at(-1), retained: active.rows[0].retained };
    }

    // Сначала измеряется очередь БД, затем граница Kafka, потом позиция потребителя.
    const {
      rows: [backlog],
    } = await this.queue.query(
      `
        SELECT
          count(*)::int AS pending,
          COALESCE(
            date_part('epoch', statement_timestamp() - min(e.occurred_at)),
            0
          ) AS age
        FROM event_deliveries d
        JOIN integration_events e USING (event_id)
        WHERE e.stream = ANY ($1)
          AND d.destination = 'kafka'
          AND d.status <> 'published'
      `,
      [this.streams],
    );
    const positions = await groupLag(
      this.admin,
      group,
      await partitionVector(this.admin, this.names),
    );
    const {
      rows: [run],
    } = await this.db.query(
      `
        SELECT
          (
            SELECT verified_at
            FROM projection_runs
            WHERE group_name = $1
          ) AS verified,
          EXISTS (
            SELECT 1 FROM projection_runs WHERE group_name = $1 AND state = 'failed'
          ) AS blocked,
          EXISTS (
            SELECT 1
            FROM quarantine_cases
            WHERE group_name = $1
              AND reconciled_at IS NULL
              AND replaced_by IS NULL
          ) AS incomplete
      `,
      [group],
    );
    const lagRecords = pendingRecords(positions);
    const lost = lagRecords === null;

    for (const p of positions) {
      metrics.projectionLag.set(
        { topic: p.topic, partition: String(p.partition) },
        lost ? NaN : Number(p.lag ?? p.offset),
      );
    }

    metrics.projectionAge.set({ consumer: this.access.auth.username }, Math.max(0, backlog.age));

    return {
      generation: group.split(".").at(-1),
      ...(this.access.auth.username === "analytics" ? { blocked: run.blocked } : {}),
      lagRecords,
      lastVerifiedAt: run.verified,
      oldestPendingSeconds: Math.max(0, backlog.age),
      measuredAt: new Date().toISOString(),
      freshness:
        run.incomplete || lost
          ? "incomplete"
          : lagRecords !== "0" || backlog.pending
            ? "lagging"
            : "caught_up",
      gaps: [...(lost ? ["RANGE_LOST"] : []), ...(run.incomplete ? ["QUARANTINE"] : [])],
    };
  }

  close() {
    return Promise.allSettled([this.db.end(), this.admin.close(), this.sender.close(true)]);
  }
}

export async function projectionControl(
  relay: string,
  access: ControlAccess[],
  host: string,
  port: number,
) {
  const keys = access.flatMap((a) =>
    a.statusSecret === undefined ? [a.secret] : [a.secret, a.statusSecret],
  );
  if (
    new Set(keys).size !== keys.length ||
    keys.some((key) => key.length < 32) ||
    new Set(access.map((a) => a.auth.username)).size !== access.length
  )
    throw Error("Shared projection credential");

  const queue = pool(relay, "relay");
  const peers = new Map(access.map((a) => [a.auth.username, new Controls(queue, a)]));
  const server = createServer(
    { headersTimeout: 4000, requestTimeout: 8000, keepAliveTimeout: 5000 },
    async (req, res) => {
      res.setHeader("cache-control", "no-store");
      const [, owner, operation] =
        /^\/(analytics|search)\/(status|store|applied|progress|authorize)$/.exec(req.url ?? "") ??
        [];
      const peer = peers.get(owner);

      if (!peer || req.method !== "POST") {
        res.writeHead(404).end();

        return;
      }

      let group: string;

      try {
        const statusOnly =
          owner === "search" && operation === "status" && !!peer.access.statusSecret;
        const { payload } = await jwtVerify(
          req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1] ?? "",
          keyOf(statusOnly ? peer.access.statusSecret! : peer.access.secret),
          {
            issuer: owner,
            audience,
            algorithms: ["HS256"],
            maxTokenAge: "30s",
            requiredClaims: ["sub", "exp", "iat"],
          },
        );
        if (
          !payload.sub ||
          (statusOnly
            ? payload.sub !== "tf.local.search.active"
            : !new RegExp(`^tf\\.local\\.${owner}\\.g[0-9]{1,16}$`).test(payload.sub)) ||
          payload.operation !== operation
        )
          throw Error("Invalid caller");
        group = payload.sub;
      } catch {
        res.writeHead(401).end();

        return;
      }

      try {
        const data = await body(req);
        const result =
          operation === "authorize"
            ? await peer.authorize(group, data)
            : operation === "store"
              ? await peer.store(group, data)
              : operation === "applied"
                ? await peer.apply(group, data)
                : operation === "progress"
                  ? await peer.progress(group, data)
                  : await peer.status(group, (data as { gate?: boolean })?.gate === true);

        res
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify(result ?? { ok: true }));
      } catch {
        res.writeHead(503).end();
      }
    },
  );

  server.maxConnections = 32;
  server.listen(port, host);
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Invalid listening address");

  return {
    address: `http://${host}:${address.port}`,
    async close() {
      server.close();
      server.closeAllConnections();
      await Promise.all([queue.end(), ...[...peers.values()].map((p) => p.close())]);
    },
  };
}

export class ProjectionClient {
  constructor(
    private address: string,
    private secret: string,
    private owner: Owner,
    private group: string,
  ) {
    if (secret.length < 32 || !group.startsWith(`tf.local.${owner}.`))
      throw Error("Invalid control credentials");
  }

  async post(operation: "store" | "applied" | "status" | "progress" | "authorize", data: unknown) {
    const token = await new SignJWT({ operation })
      .setProtectedHeader({ alg: "HS256" })
      .setAudience(audience)
      .setIssuer(this.owner)
      .setSubject(this.group)
      .setIssuedAt()
      .setExpirationTime("20s")
      .sign(keyOf(this.secret));
    const response = await fetch(`${this.address}/${this.owner}/${operation}`, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(5500),
      redirect: "error",
    });
    if (!response.ok) throw Error("Projection control unavailable");

    return response.json();
  }
}
