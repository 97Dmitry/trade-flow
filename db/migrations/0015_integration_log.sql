-- Один счётчик на ключ потока. Блокировка строки удерживается до конца бизнес-команды.
CREATE TABLE event_sequences (
  stream text NOT NULL,
  partition_key uuid NOT NULL,
  last_seq bigint NOT NULL CHECK (last_seq > 0),
  PRIMARY KEY (stream, partition_key)
);

CREATE TABLE integration_events (
  event_id uuid PRIMARY KEY,
  stream text NOT NULL CHECK (
    stream IN ('auctions', 'search-documents', 'notifications', 'settlements')
  ),
  event_type text NOT NULL,
  schema_version integer NOT NULL CHECK (schema_version > 0),
  aggregate_id uuid NOT NULL,
  aggregate_version bigint NOT NULL CHECK (aggregate_version > 0),
  business_ref text NOT NULL CHECK (length(business_ref) BETWEEN 1 AND 96),
  partition_key uuid NOT NULL,
  stream_seq bigint NOT NULL CHECK (stream_seq > 0),
  occurred_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  correlation_id uuid,
  traceparent text CHECK (traceparent ~ '^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$'),
  UNIQUE (stream, event_type, business_ref),
  UNIQUE (stream, partition_key, stream_seq),
  CHECK (
    payload @> jsonb_build_object(
      'eventId', event_id,
      'auctionId', aggregate_id,
      'eventType', event_type,
      'schemaVersion', schema_version,
      'aggregateVersion', aggregate_version::text
    )
  ),
  CHECK (
    stream = 'notifications'
    OR partition_key = aggregate_id
  )
);

CREATE INDEX integration_aggregate ON integration_events (aggregate_id, aggregate_version);

CREATE FUNCTION reject_integration_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Integration history is immutable';
END
$$;

CREATE TRIGGER immutable_integration_events
BEFORE UPDATE OR DELETE ON integration_events FOR EACH ROW
EXECUTE FUNCTION reject_integration_change();

CREATE TABLE event_deliveries (
  event_id uuid NOT NULL REFERENCES integration_events (event_id),
  destination text NOT NULL DEFAULT 'kafka',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'leased', 'blocked', 'published')),
  lease_token uuid,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_error_code varchar(64),
  published_at timestamptz,
  kafka_partition integer CHECK (kafka_partition >= 0),
  kafka_offset bigint CHECK (kafka_offset >= 0),
  PRIMARY KEY (event_id, destination),
  CHECK (
    (status = 'leased') = (lease_token IS NOT NULL)
    AND (lease_token IS NULL) = (lease_until IS NULL)
  ),
  CHECK (
    (status = 'published') = (published_at IS NOT NULL)
    AND (published_at IS NULL) = (kafka_partition IS NULL)
    AND (published_at IS NULL) = (kafka_offset IS NULL)
  )
);

CREATE INDEX event_queue_ready ON event_deliveries (destination, next_attempt_at, event_id)
WHERE status IN ('pending', 'leased');

CREATE INDEX event_queue_unfinished ON event_deliveries (event_id, destination)
WHERE status <> 'published';
