import { routing, validateEvent, type IntegrationEvent } from "@tradeflow/contracts/events";
import type { EntityManager } from "typeorm";
import { eventContext } from "../telemetry";

// Сначала захватываем все счётчики в общем порядке. Номера выдаются в порядке
// входного набора и освобождаются при откате вместе с самими событиями.
export async function appendIntegration(m: EntityManager, events: readonly IntegrationEvent[]) {
  if (!m.queryRunner?.isTransactionActive)
    throw new Error("Integration log requires a transaction");
  if (!events.length) return;

  const records = events.map((payload) => ({ ...routing(validateEvent(payload)), payload }));
  const { correlation_id, traceparent } = eventContext();

  await m.query(
    `
      WITH input AS (
        SELECT
          v ->> 'stream' stream,
          (v ->> 'partitionKey')::uuid partition_key,
          v ->> 'businessRef' ref,
          v -> 'payload' p,
          ord
        FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS t (v, ord)
      ),
      counters AS (
        INSERT INTO event_sequences (stream, partition_key, last_seq)
        SELECT stream, partition_key, count(*)
        FROM input
        GROUP BY stream, partition_key
        ORDER BY stream, partition_key
        ON CONFLICT (stream, partition_key) DO UPDATE
        SET last_seq = event_sequences.last_seq + excluded.last_seq
        RETURNING stream, partition_key, last_seq
      ),
      facts AS (
        INSERT INTO integration_events (
          event_id,
          stream,
          event_type,
          schema_version,
          aggregate_id,
          aggregate_version,
          business_ref,
          partition_key,
          stream_seq,
          occurred_at,
          payload,
          correlation_id,
          traceparent
        )
        SELECT
          (p ->> 'eventId')::uuid,
          stream,
          p ->> 'eventType',
          (p ->> 'schemaVersion')::int,
          (p ->> 'auctionId')::uuid,
          (p ->> 'aggregateVersion')::bigint,
          ref,
          partition_key,
          last_seq - (
            row_number() OVER (
              PARTITION BY stream, partition_key
              ORDER BY ord DESC
            ) - 1
          ),
          (p ->> 'occurredAt')::timestamptz,
          p,
          $2,
          $3
        FROM input
        JOIN counters USING (stream, partition_key)
        RETURNING event_id
      )
      INSERT INTO event_deliveries (event_id)
      SELECT event_id
      FROM facts
    `,
    [JSON.stringify(records), correlation_id, traceparent],
  );
}
