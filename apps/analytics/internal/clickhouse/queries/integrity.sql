-- A winning bid alone does not prove that the losing bids arrived.
WITH sequences AS (
  SELECT
    auction_id,
    count() AS bids,
    uniqExact(ordinal) AS distinct_bids,
    min(ordinal) AS first_bid,
    max(ordinal) AS last_bid,
    argMax(bid_id, ordinal) AS leader
  FROM canonical_bids
  GROUP BY auction_id
),
broken AS (
  SELECT l.auction_id AS auction_id
  FROM latest_lots l
  LEFT JOIN sequences s ON s.auction_id = l.auction_id
  LEFT JOIN canonical_deals d ON d.auction_id = l.auction_id
  WHERE s.bids != JSONExtractUInt(l.snapshot_json, 'bidCount')
    OR s.distinct_bids != s.bids
    OR (s.bids > 0 AND (s.first_bid != 1 OR s.last_bid != s.bids))
    OR (l.status = 'SOLD' AND (
      d.winning_bid_id != s.leader
      OR toString(d.seller_org_id) != JSONExtractString(l.snapshot_json, 'sellerOrgId')
      OR toString(d.amount_minor) != JSONExtractString(l.snapshot_json, 'currentMinor')
    ))
  UNION ALL
  SELECT auction_id FROM gaps
  UNION ALL
  SELECT e.auction_id AS auction_id
  FROM events e
  JOIN canonical_deals d ON d.auction_id = e.auction_id
  WHERE e.event_type = 'AuctionClosed'
    AND (e.winning_bid_id IS NULL OR e.winning_bid_id != d.winning_bid_id)
)
SELECT
  (SELECT count() FROM event_conflicts)
    + (SELECT count() FROM bid_groups WHERE NOT valid)
    + (SELECT count() FROM deal_groups WHERE NOT valid)
    + (SELECT count() FROM latest_lot_groups WHERE NOT valid),
  (SELECT uniqExact(auction_id) FROM broken),
  (SELECT countIf(previous_ends_at IS NULL) FROM canonical_bids)
