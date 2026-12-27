SELECT
  uniqExactIf(auction_id, bidder_org_id = {org:UUID}),
  countIf(own),
  uniqExactIf(auction_id, own),
  uniqExactIf(bidder_org_id, own),
  uniqExactIf(auction_id, own AND ends_at > previous_ends_at),
  countIf(own AND remaining > 0 AND remaining <= 30000),
  countIf(own AND previous_ends_at IS NOT NULL)
FROM (
  SELECT
    *,
    seller_org_id = {org:UUID} AS own,
    dateDiff('millisecond', accepted_at, previous_ends_at) AS remaining
  FROM canonical_bids
  WHERE (seller_org_id = {org:UUID} OR bidder_org_id = {org:UUID})
    AND accepted_at >= fromUnixTimestamp64Milli({start:Int64})
    AND accepted_at < fromUnixTimestamp64Milli({end:Int64})
)
