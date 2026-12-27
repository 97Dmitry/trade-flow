-- Позиции поколения — вектор по всем партициям, с идентификаторами топиков.
CREATE TABLE projection_runs (
  consumer text NOT NULL CHECK (consumer IN ('analytics', 'search', 'notifications')),
  generation text NOT NULL CHECK (generation ~ '^[a-z0-9-]{1,48}$'),
  group_name text NOT NULL UNIQUE,
  state text NOT NULL CHECK (
    state IN (
      'building',
      'catching_up',
      'verified',
      'active',
      'retained',
      'failed'
    )
  ),
  start_vector jsonb NOT NULL,
  end_vector jsonb,
  manifest_hash text,
  verified_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (consumer, generation)
);

CREATE UNIQUE INDEX projection_run_current ON projection_runs (consumer)
WHERE state = 'active';

CREATE TABLE quarantine_cases (
  case_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consumer text NOT NULL CHECK (consumer IN ('analytics', 'search', 'notifications')),
  group_name text NOT NULL,
  topic text NOT NULL,
  topic_id text NOT NULL,
  partition_no integer NOT NULL CHECK (partition_no >= 0),
  record_offset bigint NOT NULL CHECK (record_offset >= 0),
  event_id uuid,
  raw_key bytea,
  raw_value bytea,
  raw_headers jsonb NOT NULL,
  digest text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('INVALID_EVENT', 'CONFLICT', 'WRONG_CHANNEL')),
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '30 days',
  dlq_at timestamptz,
  sent_at timestamptz,
  applied_at timestamptz,
  reconciled_at timestamptz,
  UNIQUE (group_name, topic_id, partition_no, record_offset),
  CHECK (
    reconciled_at IS NULL
    OR applied_at IS NOT NULL
  )
);

CREATE INDEX quarantine_open ON quarantine_cases (consumer, opened_at)
WHERE reconciled_at IS NULL;

CREATE TABLE quarantine_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES quarantine_cases,
  action text NOT NULL CHECK (action IN ('dry-run', 'apply', 'reconcile')),
  operator_name text NOT NULL DEFAULT current_user,
  plan_hash text NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX quarantine_last_plan ON quarantine_audit (case_id, at DESC);

ALTER TABLE quarantine_cases ENABLE ROW LEVEL SECURITY;

CREATE POLICY incident_visibility ON quarantine_cases
USING (
  current_user = 'tf_operator'
  OR current_user = 'tf_' || consumer
)
WITH CHECK (
  current_user = 'tf_operator'
  OR current_user = 'tf_' || consumer
);

ALTER TABLE projection_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY generation_visibility ON projection_runs
USING (
  current_user = 'tf_operator'
  OR current_user = 'tf_' || consumer
)
WITH CHECK (
  current_user = 'tf_operator'
  OR current_user = 'tf_' || consumer
);
