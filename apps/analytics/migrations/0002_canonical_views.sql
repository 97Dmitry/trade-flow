CREATE VIEW IF NOT EXISTS event_conflicts AS
SELECT event_id
FROM events
GROUP BY event_id
HAVING uniqExact(canonical_data) > 1;

CREATE VIEW IF NOT EXISTS bid_groups AS
SELECT
  fact_id,
  argMax(
    tuple(
      auction_id,
      seller_org_id,
      bidder_org_id,
      ordinal,
      amount_minor,
      fact_at,
      previous_ends_at,
      ends_at,
      category_code
    ),
    tuple(full_fact, isNotNull(previous_ends_at))
  ) AS row_data,
  (
    max(bad_event) = 0
    AND uniqExact(
      tuple(
        auction_id,
        seller_org_id,
        bidder_org_id,
        ordinal,
        amount_minor,
        fact_at,
        ends_at,
        category_code
      )
    ) = 1
    AND uniqExact(previous_ends_at) <= 1
    AND uniqExactIf(canonical_data, full_fact = 1) <= 1
  ) AS valid
FROM (
  SELECT
    fact_id,
    auction_id,
    seller_org_id,
    assumeNotNull(bidder_org_id) AS bidder_org_id,
    assumeNotNull(ordinal) AS ordinal,
    assumeNotNull(amount_minor) AS amount_minor,
    fact_at,
    previous_ends_at,
    assumeNotNull(ends_at) AS ends_at,
    category_code,
    canonical_data,
    1 AS full_fact,
    event_id IN (
      SELECT event_id
      FROM event_conflicts
    ) AS bad_event
  FROM events
  WHERE event_type = 'BidAccepted'

  UNION ALL

  SELECT
    fact_id,
    auction_id,
    seller_org_id,
    bidder_org_id,
    ordinal,
    amount_minor,
    fact_at,
    previous_ends_at,
    ends_at,
    category_code,
    '',
    0,
    0
  FROM baseline_bids
)
GROUP BY fact_id;

CREATE VIEW IF NOT EXISTS canonical_bids AS
SELECT
  fact_id AS bid_id,
  row_data.1 AS auction_id,
  row_data.2 AS seller_org_id,
  row_data.3 AS bidder_org_id,
  row_data.4 AS ordinal,
  row_data.5 AS amount_minor,
  row_data.6 AS accepted_at,
  row_data.7 AS previous_ends_at,
  row_data.8 AS ends_at,
  row_data.9 AS category_code
FROM bid_groups
WHERE valid;

CREATE VIEW IF NOT EXISTS all_sales AS
SELECT
  fact_id,
  auction_id,
  seller_org_id,
  assumeNotNull(buyer_org_id) AS buyer_org_id,
  assumeNotNull(winning_bid_id) AS winning_bid_id,
  assumeNotNull(amount_minor) AS amount_minor,
  fact_at,
  canonical_data,
  1 AS full_fact,
  event_id IN (
    SELECT event_id
    FROM event_conflicts
  ) AS bad_event
FROM events
WHERE event_type = 'DealSettled'

UNION ALL

SELECT
  fact_id,
  auction_id,
  seller_org_id,
  buyer_org_id,
  winning_bid_id,
  amount_minor,
  fact_at,
  '',
  0,
  0
FROM baseline_deals;

CREATE VIEW IF NOT EXISTS deal_groups AS
SELECT
  fact_id,
  argMax(
    tuple(
      auction_id,
      seller_org_id,
      buyer_org_id,
      winning_bid_id,
      amount_minor,
      fact_at
    ),
    full_fact
  ) AS row_data,
  (
    max(bad_event) = 0
    AND uniqExact(
      tuple(
        auction_id,
        seller_org_id,
        buyer_org_id,
        winning_bid_id,
        amount_minor,
        fact_at
      )
    ) = 1
    AND uniqExactIf(canonical_data, full_fact = 1) <= 1
    AND countIf(
      auction_id IN (
        SELECT auction_id
        FROM all_sales
        GROUP BY auction_id
        HAVING uniqExact(fact_id) > 1
      )
    ) = 0
  ) AS valid
FROM all_sales
GROUP BY fact_id;

CREATE VIEW IF NOT EXISTS canonical_deals AS
SELECT
  fact_id AS deal_id,
  row_data.1 AS auction_id,
  row_data.2 AS seller_org_id,
  row_data.3 AS buyer_org_id,
  row_data.4 AS winning_bid_id,
  row_data.5 AS amount_minor,
  row_data.6 AS settled_at
FROM deal_groups
WHERE valid;

CREATE VIEW IF NOT EXISTS latest_lot_groups AS
SELECT
  auction_id,
  argMax(tuple(status, snapshot_json), aggregate_version) AS row_data,
  max(aggregate_version) AS last_version,
  (
    uniqExact(tuple(status, snapshot_json)) = 1
    AND max(bad_event) = 0
  ) AS valid
FROM (
  SELECT
    *,
    max(aggregate_version) OVER (PARTITION BY auction_id) AS latest
  FROM (
    SELECT
      auction_id,
      aggregate_version,
      status,
      snapshot_json,
      event_id IN (
        SELECT event_id
        FROM event_conflicts
      ) AS bad_event
    FROM events
    WHERE stream = 'auctions'

    UNION ALL

    SELECT auction_id, aggregate_version, status, snapshot_json, 0
    FROM baseline_lots
  )
)
WHERE aggregate_version = latest
GROUP BY auction_id;

CREATE VIEW IF NOT EXISTS latest_lots AS
SELECT
  auction_id,
  last_version AS aggregate_version,
  row_data.1 AS status,
  row_data.2 AS snapshot_json
FROM latest_lot_groups
WHERE valid;

CREATE VIEW IF NOT EXISTS gaps AS
SELECT d.auction_id AS auction_id
FROM canonical_deals d
LEFT JOIN canonical_bids b ON b.bid_id = d.winning_bid_id
LEFT JOIN latest_lots l ON l.auction_id = d.auction_id
WHERE b.bid_id != d.winning_bid_id
  OR b.auction_id != d.auction_id
  OR b.bidder_org_id != d.buyer_org_id
  OR b.amount_minor != d.amount_minor
  OR b.seller_org_id != d.seller_org_id
  OR l.status != 'SOLD'

UNION ALL

SELECT auction_id
FROM latest_lots
WHERE status = 'SOLD'
  AND auction_id NOT IN (
    SELECT auction_id
    FROM canonical_deals
  );
