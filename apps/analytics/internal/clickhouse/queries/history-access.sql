SELECT toUInt8(
  exists(
    SELECT 1
    FROM latest_lots
    WHERE auction_id = {id:UUID}
      AND JSONExtractString(snapshot_json, 'sellerOrgId') = toString({org:UUID})
  )
  OR exists(
    SELECT 1
    FROM canonical_bids
    WHERE auction_id = {id:UUID}
      AND (bidder_org_id = {org:UUID} OR seller_org_id = {org:UUID})
  )
)
