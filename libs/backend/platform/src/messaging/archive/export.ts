import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { validateEvent } from "@tradeflow/contracts/events";
import { readPage, type ArchivePart } from "./legacy";
import {
  kafkaAdmin,
  type BrokerAccess,
  channels,
  partitionVector,
  validateVector,
  groupLag,
  type Position,
} from "../kafka";
import { startGeneration } from "../kafka/cli";
import { streams } from "./live";

const hash = (bytes: string) => createHash("sha256").update(bytes).digest("hex");
interface Manifest {
  format: 1;
  schema: string;
  asOf: string;
  start: Position[];
  lots: number;
  facts: number;
  incomplete: number;
  files: { name: string; sha256: string; lots: number; first: string; last: string }[];
}
const fileName = (n: number) => `part-${String(n).padStart(8, "0")}.json`;

export async function openOperator(url: string) {
  if (new URL(url).username !== "tf_operator") throw Error("OPERATOR_REQUIRED");

  const db = new Client({
    connectionString: url,
    connectionTimeoutMillis: 4000,
    statement_timeout: 30000,
  });

  await db.connect();

  if ((await db.query("SELECT current_user")).rows[0].current_user !== "tf_operator") {
    await db.end();
    throw Error("OPERATOR_REQUIRED");
  }

  return db;
}

export async function exportArchive(
  url: string,
  path: string,
  options: { batch?: number; start?: Position[] } = {},
) {
  const size = options.batch ?? 250;
  if (!Number.isSafeInteger(size) || size < 1 || size > 2000) throw Error("BAD_CHUNK_SIZE");
  // Экспорт не перезаписывает предыдущий. Отсутствие manifest означает неполную копию.
  await mkdir(path, { mode: 0o700 });
  const db = await openOperator(url);

  try {
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await db.query("SET LOCAL transaction_timeout = '5min'");
    const {
      rows: [{ schema, stamp }],
    } = await db.query(
      `
        SELECT max(name) AS schema, transaction_timestamp() AS stamp
        FROM schema_migrations
      `,
    );
    const manifest: Manifest = {
      format: 1,
      schema,
      asOf: stamp.toISOString(),
      start: options.start ?? [],
      lots: 0,
      facts: 0,
      incomplete: 0,
      files: [],
    };
    let cursor: string | null = null;

    while (true) {
      const part = await readPage(db, cursor, size);
      if (!part.lots.length) break;

      const name = fileName(manifest.files.length);
      const bytes = JSON.stringify(part);

      cursor = part.lots.at(-1)!.id;
      await writeFile(join(path, name), bytes, { mode: 0o600, flag: "wx" });
      manifest.files.push({
        name,
        sha256: hash(bytes),
        lots: part.lots.length,
        first: part.lots[0].id,
        last: cursor,
      });
      manifest.lots += part.lots.length;
      manifest.facts += part.events.length;
      manifest.incomplete += part.baseline.length;
    }

    await db.query("COMMIT");
    const bytes = JSON.stringify(manifest);

    await writeFile(join(path, "manifest.json"), bytes, { mode: 0o600, flag: "wx" });

    return { manifest, hash: hash(bytes) };
  } finally {
    await db.end();
  }
}

export async function readManifest(path: string, digest: string) {
  const bytes = await readFile(join(path, "manifest.json"), "utf8");
  if (hash(bytes) !== digest) throw Error("MANIFEST_CHECKSUM");

  const manifest: Manifest = JSON.parse(bytes);
  if (manifest.format !== 1 || !Array.isArray(manifest.files)) throw Error("UNKNOWN_FORMAT");

  return manifest;
}

export async function* readArchive(path: string, digest: string) {
  const manifest = await readManifest(path, digest);
  let facts = 0,
    lots = 0,
    incomplete = 0,
    prior = "";

  for (const [n, file] of manifest.files.entries()) {
    if (file.name !== fileName(n)) throw Error("INVALID_CHUNK");

    const bytes = await readFile(join(path, file.name), "utf8");
    if (hash(bytes) !== file.sha256) throw Error("CHUNK_CHECKSUM");

    const part: ArchivePart = JSON.parse(bytes);
    if (
      part.lots.length !== file.lots ||
      part.lots[0]?.id !== file.first ||
      part.lots.at(-1)?.id !== file.last
    )
      throw Error("LOT_RANGE_MISMATCH");

    for (const lot of part.lots) {
      if (lot.id <= prior) throw Error("NON_MONOTONIC_ARCHIVE");
      prior = lot.id;
    }

    for (const event of part.events) {
      if (validateEvent(event).eventType === "NotificationRecorded")
        throw Error("REPLAY_FORBIDDEN");
    }

    facts += part.events.length;
    lots += part.lots.length;
    incomplete += part.baseline.length;
    yield part;
  }

  if (facts !== manifest.facts || lots !== manifest.lots || incomplete !== manifest.incomplete)
    throw Error("INCOMPLETE_ARCHIVE");
}

export type Projection = "analytics" | "search";

export function projectionTopics(consumer: Projection) {
  const names =
    consumer === "analytics"
      ? [channels("auctions"), channels("settlements")]
      : [channels("search-documents")];

  return names.flatMap((c) => [c.topic, c.recovery]);
}

// Вектор до снимка и точное множество ожидаемых записей внутри него исключают
// пропуск транзакций, начатых до экспорта, но завершённых после его открытия.
export async function capture(url: string, auth: BrokerAccess, consumer: Projection, path: string) {
  const admin = kafkaAdmin(auth);

  try {
    const start = await partitionVector(admin, projectionTopics(consumer));

    return await exportArchive(url, path, { start });
  } finally {
    await admin.close();
  }
}

export async function bootstrapData(
  url: string,
  auth: BrokerAccess,
  consumer: Projection,
  generation: string,
  path: string,
  digest: string,
  apply: (part: ArchivePart) => Promise<void>,
) {
  if (!/^[a-z0-9-]{1,48}$/.test(generation) || auth.username !== consumer)
    throw Error("INVALID_GENERATION");

  const group = `tf.local.${consumer}.${generation}`;
  const manifest = await readManifest(path, digest);
  const db = await openOperator(url);
  const admin = kafkaAdmin(auth);

  try {
    const topics = projectionTopics(consumer);

    validateVector(manifest.start, await partitionVector(admin, topics));
    await db.query(
      `
        INSERT INTO projection_runs (
          consumer,
          generation,
          group_name,
          state,
          start_vector,
          manifest_hash
        )
        VALUES ($1, $2, $3, 'building', $4, $5)
      `,
      [consumer, generation, group, JSON.stringify(manifest.start), digest],
    );

    try {
      for await (const part of readArchive(path, digest)) await apply(part);
      if (manifest.incomplete) throw Error("INCOMPLETE_HISTORY");
      await startGeneration(admin, group, manifest.start);
      await db.query(
        `
          UPDATE projection_runs
          SET state = 'catching_up', updated_at = clock_timestamp()
          WHERE group_name = $1
        `,
        [group],
      );
    } catch (error) {
      await db.query(
        `
          UPDATE projection_runs
          SET state = 'failed', updated_at = clock_timestamp()
          WHERE group_name = $1
        `,
        [group],
      );
      throw error;
    }

    return group;
  } finally {
    await Promise.all([db.end(), admin.close()]);
  }
}

export async function waitForFence(
  url: string,
  auth: BrokerAccess,
  consumer: Projection,
  group: string,
  path: string,
  digest: string,
  timeout = 60000,
) {
  const db = await openOperator(url);
  const admin = kafkaAdmin(auth);
  const deadline = Date.now() + timeout;

  const wait = async () => {
    if (Date.now() > deadline) throw Error("FENCE_TIMEOUT");
    await delay(200);
  };

  try {
    const manifest = await readManifest(path, digest);
    const {
      rows: [run],
    } = await db.query(
      `
        SELECT start_vector
        FROM projection_runs
        WHERE group_name = $1
          AND consumer = $2
          AND state IN ('catching_up', 'verified', 'active', 'retained')
      `,
      [group, consumer],
    );
    if (!run || manifest.incomplete) throw Error("PROJECTION_NOT_READY");

    for await (const part of readArchive(path, digest)) {
      if (!part.pending.length) continue;

      while (true) {
        const {
          rows: [row],
        } = await db.query(
          `
            SELECT count(*)::int AS found,
              count(*) FILTER (WHERE e.stream = ANY ($2) AND d.status <> 'published')::int AS waiting
            FROM integration_events e
            JOIN event_deliveries d ON d.event_id = e.event_id AND d.destination = 'kafka'
            WHERE e.event_id = ANY ($1)
          `,
          [part.pending, streams(consumer)],
        );
        if (row.found !== part.pending.length) throw Error("MISSING_DELIVERY");
        if (row.waiting === 0) break;
        await wait();
      }
    }

    const topics = projectionTopics(consumer);
    const target = await partitionVector(admin, topics);

    validateVector(run.start_vector, target);
    validateVector(manifest.start, target);
    while ((await groupLag(admin, group, target)).some((p) => p.lag !== "0")) await wait();
    validateVector(target, await partitionVector(admin, topics));
    const unresolved = await db.query(
      `
        SELECT case_id
        FROM quarantine_cases
        WHERE group_name = $1
          AND reconciled_at IS NULL
        LIMIT 1
      `,
      [group],
    );
    if (unresolved.rowCount) throw Error("OPEN_QUARANTINE");

    return target;
  } finally {
    await Promise.all([db.end(), admin.close()]);
  }
}
