SELECT
  countIf(buyer_org_id = {org:UUID}),
  toString(sumIf(toDecimal128(amount_minor, 0), buyer_org_id = {org:UUID})),
  countIf(seller_org_id = {org:UUID}),
  toString(sumIf(toDecimal128(amount_minor, 0), seller_org_id = {org:UUID})),
  uniqExactIf(
    auction_id,
    auction_id IN (
      SELECT auction_id
      FROM canonical_bids
      WHERE bidder_org_id = {org:UUID}
    )
  )
FROM canonical_deals
WHERE settled_at >= fromUnixTimestamp64Milli({start:Int64})
  AND settled_at < fromUnixTimestamp64Milli({end:Int64})
  AND (
    buyer_org_id = {org:UUID}
    OR seller_org_id = {org:UUID}
    OR auction_id IN (
      SELECT auction_id
      FROM canonical_bids
      WHERE bidder_org_id = {org:UUID}
    )
  )
