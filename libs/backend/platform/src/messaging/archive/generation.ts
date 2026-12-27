import type { Client } from "pg";
import { commitSearch, moveSearch, type SearchSwitch } from "./search-switch";
import { healthy, liveBoundary, requiredFacts, sampleProgress } from "./live";
import { openOperator, projectionTopics, type Projection } from "./export";
import {
  kafkaAdmin,
  type BrokerAccess,
  partitionVector,
  validateHistory,
  type Position,
} from "../kafka";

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
  check: (expected: T, db: Client, eventIds: string[]) => Promise<U>,
  activate: boolean,
  move?: SearchSwitch,
  live = false,
) {
  if (auth.username !== consumer) throw Error("INVALID_CONSUMER");
  if (live && !activate) throw Error("LIVE_REQUIRES_ACTIVATION");

  const deadline = Date.now() + 60000;

  const group = `tf.local.${consumer}.${generation}`;
  const db = await openOperator(url);
  const admin = kafkaAdmin(auth);
  const topics = projectionTopics(consumer);

  try {
    const locked = await db.query("SELECT pg_try_advisory_lock(hashtext($1), 2) AS ok", [consumer]);
    if (!locked.rows[0].ok) throw Error("VERIFICATION_BUSY");

    const runs = await db.query(
      `
        SELECT group_name, generation, manifest_hash, start_vector, state,
          coalesce(end_vector, start_vector) AS checkpoint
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

    const initial = await partitionVector(admin, topics);

    for (const row of runs.rows) {
      if (
        row.group_name !== `tf.local.${consumer}.${row.generation}` ||
        !/^[0-9a-f]{64}$/.test(row.manifest_hash)
      )
        throw Error("ARCHIVE_MISMATCH");
      validateHistory(row.start_vector, row.checkpoint);
      row.checkpoint = await sampleProgress(db, admin, row.group_name, initial, row.checkpoint);
    }

    await healthy(db, runs.rows);
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await db.query("SET LOCAL transaction_timeout = '5min'");
    const total = live ? null : await boundary(db, group);
    const facts = live ? await requiredFacts(db, consumer) : [];
    const expected = await reference(db);

    await db.query("COMMIT");
    const cut = live
      ? await liveBoundary(db, admin, runs.rows, group, initial, facts, deadline)
      : null;
    const target = cut?.target ?? initial;

    async function compareOffsets() {
      if (cut) return cut.confirm(true);

      for (const row of runs.rows) {
        const next = await sampleProgress(db, admin, row.group_name, target, row.checkpoint);
        if (row.group_name === group && next.some((p, i) => p.offset !== target[i].offset))
          throw Error("PROJECTION_BEHIND");
        row.checkpoint = next;
      }

      const current = await partitionVector(admin, topics);

      validateHistory(target, current);
      if (current.some((p, i) => p.offset !== target[i].offset)) throw Error("BOUNDARY_MOVED");
    }

    await compareOffsets();
    const result = await check(
      expected,
      db,
      facts.map((f) => f.id),
    );

    await compareOffsets();

    const previous =
      runs.rows
        .find((r) => r.state === "active")
        ?.group_name.split(".")
        .at(-1) ?? null;
    const operation =
      activate && move ? await moveSearch(db, move, previous, generation, target) : undefined;

    if (cut) await cut.confirm(false);
    else await compareOffsets();
    await db.query("BEGIN");
    await healthy(db, runs.rows);
    if (!live && (await boundary(db, group)) !== total) throw Error("BOUNDARY_MOVED");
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
    await db.query("INSERT INTO projection_checks (group_name, boundary) VALUES ($1, $2)", [
      group,
      JSON.stringify(end),
    ]);
    if (operation) await commitSearch(db, operation);
    await db.query("COMMIT");

    return result;
  } finally {
    // Disconnect releases the session-level operator lock even on error.
    await Promise.all([db.end(), admin.close()]);
  }
}
