import { createHash } from "node:crypto";
import { Pool } from "pg";
import { routing, validateEvent } from "@tradeflow/contracts/events";
import { kafkaProducer, channels, type BrokerAccess, type consumers } from "./client";

export const identifier = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export type Reason = "INVALID_EVENT" | "CONFLICT" | "WRONG_CHANNEL";

export class ProjectionConflict extends Error {}

export type Stream = keyof typeof consumers;
export type FailedRecord = {
  key: Buffer | null;
  value: Buffer | null;
  headerEntries: ReadonlyArray<readonly [Buffer, Buffer | null]>;
  topic: string;
  partition: number;
  offset: bigint;
};
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

export function digest(key: Buffer | null, value: Buffer | null, headers: string[][]) {
  return sha(JSON.stringify([key?.toString("base64"), value?.toString("base64"), headers]));
}

export async function preserve(
  db: Pool,
  group: string,
  stream: Stream,
  topicId: string,
  message: FailedRecord,
  reason: Reason,
  eventId: string | null,
) {
  const { owner } = channels(stream);
  const headers = message.headerEntries.map(([key, value]) => [
    key.toString("base64"),
    value?.toString("base64") ?? "",
  ]);
  const hash = digest(message.key, message.value, headers);
  const key = [group, topicId, message.partition, String(message.offset)];

  await db.query(
    `
      INSERT INTO quarantine_cases (
        group_name,
        topic_id,
        partition_no,
        record_offset,
        consumer,
        topic,
        event_id,
        raw_key,
        raw_value,
        raw_headers,
        digest,
        reason
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      ON CONFLICT DO NOTHING
    `,
    [
      ...key,
      owner,
      message.topic,
      eventId,
      message.key,
      message.value,
      JSON.stringify(headers),
      hash,
      reason,
    ],
  );
  const {
    rows: [incident],
  } = await db.query(
    `
      SELECT case_id, digest, dlq_at
      FROM quarantine_cases
      WHERE group_name = $1
        AND topic_id = $2
        AND partition_no = $3
        AND record_offset = $4
    `,
    key,
  );
  if (!incident || incident.digest !== hash) throw Error("QUARANTINE_COLLISION");

  return { caseId: incident.case_id as string, announced: Boolean(incident.dlq_at) };
}

type Action = "dry-run" | "apply" | "reconcile";

export async function redrive(url: string, auth: BrokerAccess, caseId: string, action: Action) {
  if (
    !identifier.test(caseId) ||
    auth.username !== "operator" ||
    new URL(url).username !== "tf_operator" ||
    !["dry-run", "apply", "reconcile"].includes(action)
  )
    throw Error("Not an operator command");

  const pool = new Pool({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
  });
  const db = await pool.connect();

  try {
    // Сессионная блокировка на этот случай, без открытой транзакции при отправке.
    const {
      rows: [lock],
    } = await db.query(
      `SELECT current_user AS actor, pg_try_advisory_lock(hashtextextended($1, 0)) acquired`,
      [caseId],
    );
    if (lock.actor !== "tf_operator" || !lock.acquired) throw Error("CASE_BUSY");

    const {
      rows: [row],
    } = await db.query(
      `
        SELECT q.*, e.payload
        FROM quarantine_cases q
        LEFT JOIN integration_events e ON e.event_id = q.event_id
        WHERE case_id = $1
          AND q.expires_at > clock_timestamp()
          AND reconciled_at IS NULL
          AND replaced_by IS NULL
      `,
      [caseId],
    );
    if (
      !row ||
      !row.dlq_at ||
      !row.payload ||
      row.reason !== "INVALID_EVENT" ||
      !row.raw_value ||
      row.digest !== digest(row.raw_key, row.raw_value, row.raw_headers)
    )
      throw Error("REBUILD_REQUIRED");

    const event = validateEvent(row.payload);
    const { stream, topic, partitionKey } = routing(event);
    const { owner, recovery } = channels(stream);
    const original = JSON.parse(row.raw_value.toString());
    if (
      event.eventId !== original.eventId ||
      owner !== row.consumer ||
      row.topic !== topic ||
      !row.group_name.startsWith(`tf.local.${owner}.`) ||
      row.raw_key?.toString() !== partitionKey
    )
      throw Error("WRONG_TARGET");

    const preview = {
      caseId,
      group: row.group_name as string,
      destination: recovery,
      reason: "INVALID_EVENT",
      inputVersion: Number.isSafeInteger(original.schemaVersion) ? original.schemaVersion : null,
      outputVersion: event.schemaVersion,
      action: "recover-from-integration-log",
    };
    const planHash = sha(JSON.stringify([preview, row.digest, event]));

    if (action !== "dry-run") {
      const {
        rows: [previous],
      } = await db.query(
        `
          SELECT action, plan_hash
          FROM quarantine_audit
          WHERE case_id = $1
            AND operator_name = current_user
          ORDER BY at DESC
          LIMIT 1
        `,
        [caseId],
      );
      if (
        previous?.plan_hash !== planHash ||
        previous.action !== (action === "apply" ? "dry-run" : "apply")
      )
        throw Error("REVIEW_REQUIRED");
    }

    if (action !== "reconcile" && row.sent_at) throw Error("ALREADY_SENT");
    if (action === "apply") {
      const producer = kafkaProducer(auth);

      try {
        const result = await producer.send({
          messages: [
            {
              topic: recovery,
              key: Buffer.from(partitionKey),
              value: Buffer.from(JSON.stringify({ caseId, group: preview.group, event })),
            },
          ],
        });
        if (!result.offsets?.length) throw Error("MISSING_ACK");
      } finally {
        await producer.close(true);
      }
    } else if (action === "reconcile" && (!row.sent_at || !row.applied_at))
      throw Error("UNVERIFIED_EFFECT");
    await db.query(
      `
        WITH logged AS (
          INSERT INTO quarantine_audit (case_id, action, plan_hash)
          VALUES ($1, $2, $3)
          RETURNING case_id
        )
        UPDATE quarantine_cases q
        SET
          sent_at = CASE
            WHEN $2 = 'apply' THEN clock_timestamp()
            ELSE sent_at
          END,
          reconciled_at = CASE
            WHEN $2 = 'reconcile' THEN clock_timestamp()
            ELSE reconciled_at
          END
        FROM logged
        WHERE logged.case_id = q.case_id
      `,
      [caseId, action, planHash],
    );

    return { ...preview, planHash, mode: action };
  } finally {
    db.release(true);
    await pool.end();
  }
}
