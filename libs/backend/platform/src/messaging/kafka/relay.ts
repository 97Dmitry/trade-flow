import { Pool } from "pg";
import { routing, validateEvent } from "@tradeflow/contracts/events";
import { type BrokerAccess, kafkaProducer } from "./client";
import { begin, finish, metrics, log } from "../../telemetry";

interface Delivery {
  event_id: string;
  stream: string;
  partition_key: string;
  lease_token: string;
  attempts: number;
  business_ref: string;
  payload: unknown;
  traceparent: string | null;
  correlation_id: string | null;
}

// Ограничение по времени относится только к кандидату. Ожидающий повтора,
// заблокированный или занятый предшественник остаётся барьером своего ключа.
export const queueSelection = `
  SELECT d.event_id
  FROM event_deliveries d
  JOIN integration_events e USING (event_id)
  WHERE d.destination = 'kafka'
    AND d.status IN ('pending', 'leased')
    AND d.next_attempt_at <= statement_timestamp()
    AND NOT EXISTS (
      SELECT 1
      FROM integration_events p
      JOIN event_deliveries older USING (event_id)
      WHERE p.stream = e.stream
        AND p.partition_key = e.partition_key
        AND p.stream_seq < e.stream_seq
        AND older.destination = d.destination
        AND older.status <> 'published'
    )
  ORDER BY d.next_attempt_at, d.event_id
  LIMIT $1
  FOR UPDATE OF d SKIP LOCKED
`;
const owned = `
  event_id = $1
  AND destination = 'kafka'
  AND status = 'leased'
  AND lease_token = $2
  AND lease_until > clock_timestamp()
`;

export class KafkaRelay {
  private readonly db: Pool;
  private readonly producer;

  constructor(connectionString: string, auth: BrokerAccess) {
    if (auth.username !== "relay" || new URL(connectionString).username !== "tf_relay")
      throw Error("Invalid relay role");
    this.db = new Pool({
      connectionString,
      max: 5,
      connectionTimeoutMillis: 3000,
      statement_timeout: 5000,
    });
    this.db.on("error", () => log.warn({ code: "RELAY_CONNECTION_LOST" }));
    this.producer = kafkaProducer(auth);
  }

  async claim(limit = 100, leaseMs = 30000) {
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isInteger(leaseMs) ||
      leaseMs < 100 ||
      leaseMs > 60000
    )
      throw Error("Invalid lease");

    // Один автокоммит. Сетевой вызов начинается только после получения результата.
    const result = await this.db.query<Delivery>(
      `
        WITH ready AS (${queueSelection}),
        deadline AS MATERIALIZED (
          SELECT clock_timestamp() + $2 * interval '1 millisecond' AS expires
        )
        UPDATE event_deliveries d
        SET
          status = 'leased',
          lease_token = gen_random_uuid(),
          lease_until = deadline.expires,
          next_attempt_at = deadline.expires,
          attempts = d.attempts + 1
        FROM ready
        JOIN integration_events e USING (event_id),
        deadline
        WHERE d.event_id = ready.event_id
          AND d.destination = 'kafka'
        RETURNING
          e.event_id,
          e.stream,
          e.partition_key,
          e.business_ref,
          e.payload,
          e.traceparent,
          e.correlation_id,
          d.lease_token,
          d.attempts
      `,
      [limit, leaseMs],
    );

    return result.rows;
  }

  async confirm(row: Delivery, ack: { partition: number; offset: bigint }) {
    const result = await this.db.query(
      `
        UPDATE event_deliveries
        SET
          status = 'published',
          lease_token = NULL,
          lease_until = NULL,
          last_error_code = NULL,
          published_at = clock_timestamp(),
          kafka_partition = $3,
          kafka_offset = $4
        WHERE ${owned}
      `,
      [row.event_id, row.lease_token, ack.partition, ack.offset.toString()],
    );

    return result.rowCount === 1;
  }

  private async fail(row: Delivery, permanent: boolean) {
    const backoff =
      Math.min(60000, 500 * 2 ** Math.min(row.attempts, 8)) * (0.5 + Math.random() / 2);
    const result = await this.db.query(
      `
        UPDATE event_deliveries
        SET
          status = $3,
          lease_token = NULL,
          lease_until = NULL,
          last_error_code = $4,
          next_attempt_at = clock_timestamp() + $5 * interval '1 millisecond'
        WHERE ${owned}
      `,
      [
        row.event_id,
        row.lease_token,
        permanent ? "blocked" : "pending",
        permanent ? "INVALID_EVENT" : "BROKER_UNCONFIRMED",
        backoff,
      ],
    );

    return !result.rowCount ? "expired" : permanent ? "blocked" : "retry";
  }

  async publish(row: Delivery, leaseMs = 30000) {
    let message;

    try {
      const event = validateEvent(row.payload);
      const route = routing(event);
      if (
        route.stream !== row.stream ||
        event.eventId !== row.event_id ||
        route.businessRef !== row.business_ref ||
        route.partitionKey !== row.partition_key
      )
        throw Error("Invalid route");
      message = {
        topic: route.topic,
        key: Buffer.from(route.partitionKey),
        value: Buffer.from(JSON.stringify(event)),
      };
    } catch {
      return this.fail(row, true);
    }

    // Записи в конце порции могли дождаться истечения своей аренды.
    const extension = await this.db.query(
      `
        UPDATE event_deliveries
        SET
          lease_until = statement_timestamp() + $3 * interval '1 millisecond',
          next_attempt_at = statement_timestamp() + $3 * interval '1 millisecond'
        WHERE ${owned}
      `,
      [row.event_id, row.lease_token, leaseMs],
    );
    if (!extension.rowCount) return "expired";

    const scope = begin("events.publish", row.correlation_id ?? row.event_id, row.traceparent);
    const start = performance.now();
    const span = scope.span?.spanContext();
    const traceparent = span ? `00-${span.traceId}-${span.spanId}-01` : row.traceparent;
    const headers = new Map([[Buffer.from("schemaVersion"), Buffer.from("1")]]);
    if (traceparent) headers.set(Buffer.from("traceparent"), Buffer.from(traceparent));
    headers.set(Buffer.from("correlationId"), Buffer.from(scope.requestId));

    try {
      const ack = (await this.producer.send({ messages: [{ ...message, headers }] })).offsets?.[0];
      if (!ack || ack.offset < 0n) throw Error("Missing ack");

      return (await this.confirm(row, ack)) ? "published" : "expired";
    } catch {
      scope.code = "BROKER_UNCONFIRMED";

      return this.fail(row, false);
    } finally {
      finish(scope, "events.publish", performance.now() - start, { eventId: row.event_id });
    }
  }

  async flush(limit = 100, leaseMs = 30000) {
    const batch = await this.claim(limit, leaseMs).catch((error) => {
      metrics.observeTask("relay", "read", false);
      throw error;
    });

    metrics.observeTask("relay", "read", true);
    const stats = { claimed: batch.length, retry: 0, blocked: 0, published: 0, expired: 0 };

    // До восьми одновременно. Больше одной позиции ключа в порции не бывает.
    for (let i = 0; i < batch.length; i += 8) {
      const outcomes = await Promise.allSettled(
        batch.slice(i, i + 8).map((row) => this.publish(row, leaseMs)),
      );

      for (const result of outcomes) {
        if (result.status === "rejected") throw result.reason;
        stats[result.value]++;
        metrics.kafkaRelay.inc({ result: result.value });
      }
    }

    return stats;
  }

  async observe() {
    const {
      rows: [row],
    } = await this.db.query(`
      SELECT
        count(*) pending,
        COALESCE(
          extract(epoch from clock_timestamp() - min(recorded_at)),
          0
        ) age
      FROM event_deliveries
      JOIN integration_events USING (event_id)
      WHERE destination = 'kafka'
        AND status <> 'published'
    `);

    metrics.kafkaPending.set(Number(row.pending));
    metrics.kafkaAge.set(Number(row.age));
  }

  async close() {
    await Promise.all([this.producer.close(true), this.db.end()]);
  }
}
