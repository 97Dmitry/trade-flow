-- A winning bid alone does not prove that the losing bids arrived.
WITH sequences AS (
  SELECT
    auction_id,
    count() AS bids,
    uniqExact(ordinal) AS distinct_bids,
    min(ordinal) AS first_bid,
    max(ordinal) AS last_bid,
    argMax(bid_id, ordinal) AS leader,
    argMax(bidder_org_id, ordinal) AS winner,
    max(accepted_at) AS latest_bid,
    min(seller_org_id) AS seller,
    max(seller_org_id) AS last_seller,
    countIf(seller_org_id = bidder_org_id) AS self_bids,
    arraySort(groupArray(tuple(ordinal, amount_minor, accepted_at))) AS chain
  FROM canonical_bids
  GROUP BY auction_id
),
broken AS (
  -- The denominator includes every canonical bid. A uniform seller and no
  -- self-bids are both necessary to exclude that seller from the gap.
  SELECT l.auction_id AS auction_id, 0 AS ambiguous,
    s.bids > 0 AND (
      s.self_bids > 0 OR s.seller != s.last_seller
      OR toString(s.seller) != JSONExtractString(l.snapshot_json, 'sellerOrgId')
    ) AS disputed_seller
  FROM latest_lots l
  LEFT JOIN sequences s ON s.auction_id = l.auction_id
  LEFT JOIN canonical_deals d ON d.auction_id = l.auction_id
  WHERE s.bids != JSONExtractUInt(l.snapshot_json, 'bidCount')
    OR s.distinct_bids != s.bids
    OR disputed_seller
    OR (s.bids > 0 AND (
      s.first_bid != 1 OR s.last_bid != s.bids
      OR arrayExists(i -> i > 1 AND (
        s.chain[i].2 <= s.chain[i - 1].2 OR s.chain[i].3 < s.chain[i - 1].3
      ), arrayEnumerate(s.chain))
    ))
    OR (l.status = 'SOLD' AND (
      d.winning_bid_id != s.leader
      OR d.buyer_org_id != s.winner
      OR d.settled_at < s.latest_bid
      OR toString(d.seller_org_id) != JSONExtractString(l.snapshot_json, 'sellerOrgId')
      OR toString(d.amount_minor) != JSONExtractString(l.snapshot_json, 'currentMinor')
    ))
  UNION ALL
  SELECT auction_id, 0, 0 FROM gaps
  UNION ALL
  SELECT e.auction_id AS auction_id, e.fact_at != d.settled_at AS ambiguous, 0
  FROM events e
  JOIN canonical_deals d ON d.auction_id = e.auction_id
  WHERE e.event_type = 'AuctionClosed'
    AND (e.winning_bid_id IS NULL OR e.winning_bid_id != d.winning_bid_id
      OR e.status != 'SOLD' OR e.fact_at != d.settled_at)
  UNION ALL
  SELECT e.auction_id AS auction_id, 0 AS ambiguous, 0
  FROM events e
  LEFT JOIN latest_lots l ON l.auction_id = e.auction_id
  WHERE e.event_type = 'DealSettled' AND e.aggregate_version != l.aggregate_version
),
-- Preserve the scope of every gap, including missing losing bids. Without a
-- consistent settlement date we cannot exclude that lot from a report.
affected AS (
  SELECT
    uniqExact(b.auction_id) AS gap_count,
    countIf(b.ambiguous OR d.auction_id = toUUID('00000000-0000-0000-0000-000000000000')) AS undated,
    groupUniqArray(4097)(tuple(
      toUnixTimestamp64Milli(d.settled_at),
      if(NOT b.disputed_seller
        AND toString(d.seller_org_id) = JSONExtractString(l.snapshot_json, 'sellerOrgId')
        AND d.buyer_org_id != d.seller_org_id, toString(d.seller_org_id), '')
    )) AS affected_sales
  FROM broken b
  LEFT JOIN canonical_deals d ON d.auction_id = b.auction_id
  LEFT JOIN latest_lots l ON l.auction_id = b.auction_id
)
SELECT
  (SELECT count() FROM event_conflicts)
    + (SELECT count() FROM bid_groups WHERE NOT valid)
    + (SELECT count() FROM deal_groups WHERE NOT valid)
    + (SELECT count() FROM latest_lot_groups WHERE NOT valid),
  gap_count,
  (SELECT countIf(previous_ends_at IS NULL) FROM canonical_bids),
  undated,
  arrayMap(x -> x.1, affected_sales),
  arrayMap(x -> x.2, affected_sales)
FROM affected
