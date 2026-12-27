CREATE SCHEMA IF NOT EXISTS notification_delivery;

REVOKE ALL ON SCHEMA notification_delivery FROM PUBLIC;

CREATE TABLE IF NOT EXISTS notification_delivery.inbox (
  event_id uuid PRIMARY KEY,
  notification_id uuid NOT NULL UNIQUE,
  recipient_id uuid NOT NULL,
  org_id uuid NOT NULL,
  auction_id uuid NOT NULL,
  aggregate_version bigint NOT NULL CHECK (aggregate_version > 0),
  kind text NOT NULL CHECK (kind IN ('OUTBID', 'SOLD', 'WON', 'LOST', 'UNSOLD')),
  recorded_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'leased', 'delivered')),
  lease_token uuid,
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  delivered_at timestamptz,
  CHECK ((status = 'leased') = (lease_token IS NOT NULL)),
  CHECK ((status = 'delivered') = (delivered_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS notification_pending
ON notification_delivery.inbox (available_at, event_id)
WHERE status <> 'delivered';

GRANT USAGE ON SCHEMA notification_delivery TO tf_notifications;

GRANT SELECT,
  INSERT (
    event_id,
    notification_id,
    recipient_id,
    org_id,
    auction_id,
    aggregate_version,
    kind,
    recorded_at
  ),
  UPDATE (status, lease_token, attempts, available_at, delivered_at)
ON notification_delivery.inbox
TO tf_notifications;
