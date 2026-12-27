SELECT
  toString(
    if({bucket:String} = 'month', toStartOfMonth(settled_at), toDate(settled_at))
  ) AS period,
  if(
    {group:String} = 'category',
    if(empty(b.category_code), 'unknown', b.category_code),
    ''
  ) AS category,
  count(),
  toString(sum(toDecimal128(d.amount_minor, 0)))
FROM canonical_deals d
LEFT JOIN (
  SELECT bid_id, category_code
  FROM canonical_bids
  WHERE if({side:String} = 'buy', bidder_org_id, seller_org_id) = {org:UUID}
) b ON d.winning_bid_id = b.bid_id
WHERE if({side:String} = 'buy', buyer_org_id, d.seller_org_id) = {org:UUID}
  AND settled_at >= fromUnixTimestamp64Milli({start:Int64})
  AND settled_at < fromUnixTimestamp64Milli({end:Int64})
GROUP BY period, category
ORDER BY period, category
LIMIT 10001
