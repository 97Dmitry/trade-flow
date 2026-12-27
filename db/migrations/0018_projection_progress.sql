-- Позиции Kafka для новых поколений подтверждаются обработчиком до commit.
-- У прежних поколений доказана только последняя успешная сверка либо импорт.
ALTER TABLE projection_runs
  ADD COLUMN pending_events uuid[],
  ADD COLUMN staged_digest text CHECK (staged_digest ~ '^[0-9a-f]{64}$');

CREATE TABLE projection_progress (
  group_name text NOT NULL REFERENCES projection_runs (group_name),
  topic text NOT NULL,
  topic_id text NOT NULL,
  partition_no integer NOT NULL CHECK (partition_no >= 0),
  applied_until bigint NOT NULL CHECK (applied_until >= 0),
  PRIMARY KEY (group_name, topic, partition_no)
);

INSERT INTO projection_progress (group_name, topic, topic_id, partition_no, applied_until)
SELECT group_name, p->>'topic', p->>'id', (p->>'partition')::integer, (p->>'offset')::bigint
FROM projection_runs
CROSS JOIN LATERAL jsonb_array_elements(coalesce(end_vector, start_vector)) AS p
WHERE state IN ('catching_up', 'verified', 'active', 'retained')
  AND consumer IN ('analytics', 'search');

ALTER TABLE projection_progress ENABLE ROW LEVEL SECURITY;

CREATE POLICY progress_visibility ON projection_progress
USING (
  EXISTS (
    SELECT 1
    FROM projection_runs r
    WHERE r.group_name = projection_progress.group_name
  )
);

CREATE TABLE projection_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_name text NOT NULL REFERENCES projection_runs (group_name),
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  boundary jsonb NOT NULL
);

INSERT INTO projection_checks (group_name, checked_at, boundary)
SELECT group_name, verified_at, end_vector
FROM projection_runs
WHERE end_vector IS NOT NULL AND verified_at IS NOT NULL;
