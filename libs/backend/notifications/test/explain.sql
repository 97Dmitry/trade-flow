-- Изолированная БД: $1 orgId (NULL для LOST), $2 eventId, $3 kind, $4 auctionId.
EXPLAIN (FORMAT JSON)
WITH signals AS (
  INSERT INTO notifications (recipient_user_id, org_id, source_event_id, kind, resource_id)
  SELECT user_id, org_id, $2, $3, $4
  FROM memberships
  WHERE status = 'active'
    AND (
      org_id = $1
      OR (
        $3 = 'LOST'
        AND org_id IN (
          SELECT p.org_id
          FROM auction_participants p
          JOIN deals d ON d.auction_id = p.auction_id
          WHERE p.auction_id = $4
            AND p.org_id <> d.buyer_org_id
        )
      )
    )
  ON CONFLICT (recipient_user_id, org_id, source_event_id, kind)
  WHERE source_event_id IS NOT NULL DO NOTHING
  RETURNING
    id,
    created_at,
    recipient_user_id,
    org_id,
    kind,
    resource_id,
    source_event_id,
    'notifications' AS stream,
    recipient_user_id AS aggregate_id,
    1 AS version,
    jsonb_build_object('orgId', org_id) AS payload
)
INSERT INTO outbox (
  stream,
  aggregate_id,
  version,
  payload,
  correlation_id,
  traceparent
)
SELECT s.stream, s.aggregate_id, s.version, s.payload, e.correlation_id, e.traceparent
FROM signals s
JOIN outbox e ON e.event_id = s.source_event_id;
