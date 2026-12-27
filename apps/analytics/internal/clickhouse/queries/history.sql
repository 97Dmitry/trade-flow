SELECT
  toUInt64(ordinal),
  toString(amount_minor),
  accepted_at,
  ends_at
FROM canonical_bids
WHERE auction_id = {id:UUID}
  AND ordinal > {cursor:UInt64}
  AND (
    seller_org_id = {org:UUID}
    OR auction_id IN (
      SELECT auction_id
      FROM canonical_bids
      WHERE auction_id = {id:UUID}
        AND bidder_org_id = {org:UUID}
    )
  )
ORDER BY ordinal
LIMIT {limit:UInt64}
