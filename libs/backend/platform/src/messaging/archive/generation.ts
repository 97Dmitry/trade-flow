import type { Client } from "pg";
import { openOperator, projectionTopics, type Projection } from "./export";
import { kafkaAdmin, type BrokerAccess } from "../kafka/client";
import { groupLag, partitionVector, validateVector, type Position } from "../kafka/positions";

async function boundary(db: Client, group: string) {
  const {
    rows: [row],
  } = await db.query(
    `
      SELECT
        EXISTS (
          SELECT 1
          FROM event_deliveries
          WHERE destination = 'kafka'
            AND status <> 'published'
        ) AS pending,
        EXISTS (
          SELECT 1
          FROM quarantine_cases
          WHERE group_name = $1
            AND reconciled_at IS NULL
        ) AS incident,
        EXISTS (
          SELECT 1
          FROM auctions
          WHERE status = 'PUBLISHED'
            AND ends_at <= clock_timestamp()
        ) AS due,
        (
          SELECT count(*)::text
          FROM integration_events
        ) AS total
    `,
    [group],
  );
  if (row.pending) throw Error("QUEUE_NOT_EMPTY");
  if (row.incident) throw Error("OPEN_QUARANTINE");
  if (row.due) throw Error("PENDING_SETTLEMENT");

  return row.total as string;
}

// Do not hold a business lock or keep a snapshot open during remote IO. A
// concurrent commit changes the immutable log or the partition vector; in
// either case the comparison must be made again at a new boundary.
export async function verifyGeneration<T, U>(
  url: string,
  auth: BrokerAccess,
  consumer: Projection,
  generation: string,
  reference: (db: Client) => Promise<T>,
  check: (expected: T) => Promise<U>,
  activate: boolean,
  move?: (previous: string | null) => Promise<() => Promise<void>>,
) {
  if (auth.username !== consumer) throw Error("INVALID_CONSUMER");

  const group = `tf.local.${consumer}.${generation}`;
  const db = await openOperator(url);
  const admin = kafkaAdmin(auth);
  const topics = projectionTopics(consumer);
  let compensate: (() => Promise<void>) | undefined;

  try {
    const locked = await db.query("SELECT pg_try_advisory_lock(hashtext($1), 2) AS ok", [consumer]);
    if (!locked.rows[0].ok) throw Error("VERIFICATION_BUSY");

    const runs = await db.query(
      `
        SELECT group_name, state, coalesce(end_vector, start_vector)
        checkpoint
        FROM projection_runs
        WHERE consumer = $1
          AND (
            group_name = $2
            OR state = 'active'
          )
      `,
      [consumer, group],
    );
    const run = runs.rows.find((r) => r.group_name === group);
    if (!run || !["catching_up", "verified", "retained", "active"].includes(run.state))
      throw Error("PROJECTION_NOT_READY");

    const target = await partitionVector(admin, topics);

    validateVector(run.checkpoint, target);
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await db.query("SET LOCAL transaction_timeout = '5min'");
    const total = await boundary(db, group);
    const expected = await reference(db);

    await db.query("COMMIT");

    async function compareOffsets() {
      const current = await partitionVector(admin, topics);

      validateVector(target, current);
      const lag = await groupLag(admin, group, current);
      if (lag.some((p, i) => p.committed !== p.offset || p.offset !== target[i].offset))
        throw Error("PROJECTION_BEHIND");

      const active = runs.rows.find((r) => r.state === "active" && r.group_name !== group);

      if (activate && active) {
        const previous = await groupLag(admin, active.group_name, current);
        if (
          previous.some(
            (p, i) => p.committed === null || BigInt(p.committed) > BigInt(lag[i].committed!),
          )
        )
          throw Error("GENERATION_REGRESSION");
      }
    }

    await compareOffsets();
    const result = await check(expected);

    await compareOffsets();

    if (activate && move) {
      const previous =
        runs.rows
          .find((r) => r.state === "active")
          ?.group_name.split(".")
          .at(-1) ?? null;

      compensate = await move(previous);
    }

    await db.query("BEGIN");
    if ((await boundary(db, group)) !== total) throw Error("BOUNDARY_MOVED");
    if (activate)
      await db.query(
        `
          UPDATE projection_runs
          SET state = 'retained', updated_at = clock_timestamp()
          WHERE consumer = $1
            AND group_name <> $2
            AND state = 'active'
        `,
        [consumer, group],
      );

    const end: Position[] = target;
    const r = await db.query(
      `
        UPDATE projection_runs
        SET
          end_vector = $2,
          verified_at = clock_timestamp(),
          updated_at = clock_timestamp(),
          state = CASE
            WHEN $3 THEN 'active'
            WHEN state = 'catching_up' THEN 'verified'
            ELSE state
          END
        WHERE group_name = $1
          AND state = $4
      `,
      [group, JSON.stringify(end), activate, run.state],
    );
    if (r.rowCount !== 1) throw Error("GENERATION_MOVED");
    await db.query("COMMIT");

    return result;
  } catch (error) {
    if (compensate) {
      try {
        await compensate();
      } catch {
        throw Error("ALIAS_RECONCILIATION_REQUIRED");
      }
    }

    throw error;
  } finally {
    // Disconnect releases the session-level operator lock even on error.
    await Promise.all([db.end(), admin.close()]);
  }
}
