CREATE TABLE IF NOT EXISTS events (
  event_id UUID,
  event_type LowCardinality(String),
  schema_version UInt16,
  auction_id UUID,
  aggregate_version UInt64,
  occurred_at DateTime64(3, 'UTC'),
  fact_at DateTime64(3, 'UTC'),
  fact_id UUID,
  seller_org_id UUID,
  buyer_org_id Nullable(UUID),
  bidder_org_id Nullable(UUID),
  winning_bid_id Nullable(UUID),
  ordinal Nullable(UInt64),
  amount_minor Nullable(UInt64),
  category_code LowCardinality(String),
  status LowCardinality(String),
  previous_ends_at Nullable(DateTime64(3, 'UTC')),
  ends_at Nullable(DateTime64(3, 'UTC')),
  snapshot_json String,
  canonical_data String,
  stream LowCardinality(String),
  source_kind LowCardinality(String),
  source_topic LowCardinality(String),
  source_partition Int32,
  source_offset Int64,
  received_at DateTime64(3, 'UTC') DEFAULT now64(3)
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(fact_at)
ORDER BY (event_type, toDate(fact_at), auction_id, fact_id, aggregate_version);

CREATE TABLE IF NOT EXISTS baseline_bids (
  fact_id UUID,
  auction_id UUID,
  seller_org_id UUID,
  bidder_org_id UUID,
  ordinal UInt64,
  amount_minor UInt64,
  fact_at DateTime64(3, 'UTC'),
  previous_ends_at Nullable(DateTime64(3, 'UTC')),
  ends_at DateTime64(3, 'UTC'),
  category_code String
)
ENGINE = MergeTree
ORDER BY (auction_id, fact_id);

CREATE TABLE IF NOT EXISTS baseline_deals (
  fact_id UUID,
  auction_id UUID,
  seller_org_id UUID,
  buyer_org_id UUID,
  winning_bid_id UUID,
  amount_minor UInt64,
  fact_at DateTime64(3, 'UTC')
)
ENGINE = MergeTree
ORDER BY (auction_id, fact_id);

CREATE TABLE IF NOT EXISTS baseline_lots (
  auction_id UUID,
  aggregate_version UInt64,
  status String,
  snapshot_json String,
  unavailable Array(String)
)
ENGINE = MergeTree
ORDER BY (auction_id, aggregate_version);

CREATE TABLE IF NOT EXISTS verified (
  verified_at DateTime64(3, 'UTC'),
  manifest_hash String
)
ENGINE = MergeTree
ORDER BY verified_at;
