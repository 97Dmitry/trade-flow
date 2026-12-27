SELECT
  toString(toDate(accepted_at, 'UTC')) AS day,
  toHour(accepted_at, 'UTC') AS hour,
  count(),
  uniqExact(auction_id)
FROM canonical_bids
WHERE bidder_org_id = {org:UUID}
  AND accepted_at >= fromUnixTimestamp64Milli({start:Int64})
  AND accepted_at < fromUnixTimestamp64Milli({end:Int64})
GROUP BY day, hour
ORDER BY day, hour
