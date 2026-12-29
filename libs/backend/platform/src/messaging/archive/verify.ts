import { routing, validateEvent } from "@tradeflow/contracts/events";
import type { QueryResult } from "pg";
import { openOperator } from "./export";
import {
  channels,
  consumers,
  kafkaAdmin,
  type BrokerAccess,
  partitionVector,
  groupLag,
} from "../kafka";

export async function verifyEvents(url: string) {
  const db = await openOperator(url);
  const stats = { published: 0, pending: 0, blocked: 0 };

  try {
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await db.query("SET LOCAL transaction_timeout = '5min'");
    let after: string | null = null;

    for (;;) {
      const page: QueryResult = await db.query(
        `
          SELECT e.*, d.status, b.id AS bid, d2.id AS deal
          FROM integration_events e
          LEFT JOIN event_deliveries d ON d.event_id = e.event_id
            AND d.destination = 'kafka'
          LEFT JOIN bids b ON e.event_type = 'BidAccepted'
            AND b.id = (e.payload #>> '{data,bidId}')::uuid
            AND b.auction_id = e.aggregate_id
            AND b.amount_minor::text = e.payload #>> '{data,amountMinor}'
          LEFT JOIN deals d2 ON e.event_type = 'DealSettled'
            AND d2.id = (e.payload #>> '{data,dealId}')::uuid
            AND d2.auction_id = e.aggregate_id
            AND d2.amount_minor::text = e.payload #>> '{data,amountMinor}'
            AND d2.winning_bid_id::text = e.payload #>> '{data,winningBidId}'
          WHERE (
              $1::uuid IS NULL
              OR e.event_id > $1
            )
          ORDER BY e.event_id
          LIMIT 500
        `,
        [after],
      );
      if (!page.rows.length) break;

      for (const row of page.rows) {
        const event = validateEvent(row.payload);
        const route = routing(event);
        if (
          !row.status ||
          row.stream !== route.stream ||
          row.partition_key !== route.partitionKey ||
          row.business_ref !== route.businessRef ||
          (event.eventType === "BidAccepted" && !row.bid) ||
          (event.eventType === "DealSettled" && !row.deal)
        )
          throw Error("INTEGRATION_MISMATCH");

        if (row.status === "published") stats.published++;
        else {
          stats.pending++;
          if (row.status === "blocked") stats.blocked++;
        }

        after = row.event_id;
      }
    }

    const sequences = await db.query(`
      SELECT 1
      FROM event_sequences s
      FULL JOIN (
        SELECT stream, partition_key, count(*) n, max(stream_seq) seq
        FROM integration_events
        GROUP BY stream, partition_key
      ) e USING (stream, partition_key)
      WHERE s.last_seq IS DISTINCT FROM e.n
        OR e.seq <> e.n
      LIMIT 1
    `);
    if (sequences.rowCount) throw Error("SEQUENCE_GAP");
    await db.query("COMMIT");

    return stats;
  } finally {
    await db.end();
  }
}

export async function eventsStatus(url: string, inspector?: BrokerAccess, availableBytes?: bigint) {
  const db = await openOperator(url);

  try {
    const {
      rows: [queue],
    } = await db.query(`
      SELECT
        count(*) FILTER (WHERE status <> 'published') pending,
        count(*) FILTER (WHERE status = 'blocked') blocked,
        coalesce(max(attempts), 0) attempts,
        coalesce(
          extract(
            epoch FROM statement_timestamp() - min(recorded_at) FILTER (WHERE status <> 'published')
          ),
          0
        )::float8 oldest_seconds,
        coalesce(
          sum(pg_column_size(e) + pg_column_size(d)) FILTER (
            WHERE recorded_at > statement_timestamp() - interval '5 minutes'
          ),
          0
        ) bytes_5min,
        pg_total_relation_size('integration_events') + pg_total_relation_size('event_deliveries') bytes
      FROM integration_events e
      JOIN event_deliveries d USING (event_id)
    `);
    const {
      rows: [cases],
    } = await db.query(`
      SELECT
        count(*) open,
        min(expires_at) first_expiry,
        count(*) FILTER (
          WHERE expires_at <= now() + interval '72 hours'
        ) urgent
      FROM quarantine_cases
      WHERE reconciled_at IS NULL
        AND replaced_by IS NULL
    `);
    const { rows: incidents } = await db.query(`
      SELECT case_id, group_name, reason, dlq_at, sent_at, applied_at
      FROM quarantine_cases
      WHERE reconciled_at IS NULL AND replaced_by IS NULL
      ORDER BY opened_at, case_id
      LIMIT 50
    `);
    const { rows: replacements } = await db.query(`
      SELECT r.operation_id, r.consumer, r.source_group, r.target_group, r.operator_name,
        r.planned_at, r.phase, coalesce(p.revision, 1) AS revision, p.previous_hash,
        coalesce(p.plan_hash, r.plan_hash) AS plan_hash, r.committed_at, r.committed_hash,
        coalesce(r.boundary, p.plan -> 'boundary', r.plan -> 'boundary') AS boundary,
        coalesce(p.plan, r.plan) -> 'cases' AS incidents,
        coalesce(p.plan, r.plan) -> 'lost' AS lost, coalesce(p.plan, r.plan) -> 'progress' AS progress,
        r.plan ->> 'snapshot' AS snapshot
      FROM projection_replacements r
      LEFT JOIN LATERAL (
        SELECT revision, previous_hash, plan_hash, plan
        FROM projection_revisions
        WHERE operation_id = r.operation_id
        ORDER BY revision DESC
        LIMIT 1
      ) p ON true
      ORDER BY r.planned_at DESC, r.operation_id
      LIMIT 50
    `);
    const { rows: runs } = await db.query(
      `
        SELECT consumer, generation, group_name, state, updated_at
        FROM projection_runs
        ORDER BY 1, 2
      `,
    );
    const growth = BigInt(queue.bytes_5min);
    const result = {
      queue,
      cases,
      incidents,
      replacements,
      runs,
      diskEstimateSeconds:
        availableBytes !== undefined && growth > 0n
          ? String((availableBytes * 300n) / growth)
          : null,
    };
    if (!inspector) return { ...result, lag: null };

    const { rows: progress } = await db.query(`
      SELECT group_name, topic, topic_id, partition_no, applied_until::text
      FROM projection_progress
    `);
    const applied = new Map(
      progress.map((r) => [
        `${r.group_name}:${r.topic}:${r.topic_id}:${r.partition_no}`,
        r.applied_until,
      ]),
    );
    const admin = kafkaAdmin(inspector);

    try {
      const vectors = await partitionVector(
        admin,
        Object.keys(consumers).flatMap((stream) => {
          const c = channels(stream as keyof typeof consumers);

          return [c.topic, c.recovery];
        }),
      );
      const lag: Record<string, unknown> = {};

      for (const row of [
        ...runs,
        { consumer: "notifications", group_name: "tf.local.notifications.live" },
      ]) {
        const relevant = vectors.filter(
          (p) =>
            p.topic.includes(
              "." +
                (row.consumer === "search"
                  ? "search-documents"
                  : row.consumer === "notifications"
                    ? "notifications"
                    : "auctions") +
                ".",
            ) ||
            (row.consumer === "analytics" && p.topic.includes(".settlements.")),
        );

        lag[row.group_name] = (await groupLag(admin, row.group_name, relevant)).map((p) => ({
          ...p,
          applied: applied.get(`${row.group_name}:${p.topic}:${p.id}:${p.partition}`) ?? null,
        }));
      }

      return { ...result, lag };
    } catch {
      return { ...result, lag: null, warning: "BROKER_UNAVAILABLE" };
    } finally {
      await admin.close();
    }
  } finally {
    await db.end();
  }
}
