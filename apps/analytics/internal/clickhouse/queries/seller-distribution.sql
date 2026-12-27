SELECT n, count()
FROM (
  SELECT count() AS n
  FROM canonical_bids
  WHERE seller_org_id = {org:UUID}
    AND accepted_at >= fromUnixTimestamp64Milli({start:Int64})
    AND accepted_at < fromUnixTimestamp64Milli({end:Int64})
  GROUP BY auction_id
)
GROUP BY n
ORDER BY n
LIMIT 10001
