-- Решение и исход инцидентов записываются в одном COMMIT с выбором группы.
ALTER TABLE projection_runs ADD UNIQUE (consumer, group_name);

CREATE TABLE projection_replacements (
  operation_id uuid PRIMARY KEY,
  consumer text NOT NULL CHECK (consumer IN ('analytics', 'search')),
  source_group text NOT NULL,
  target_group text NOT NULL,
  operator_name text NOT NULL DEFAULT current_user,
  planned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  plan jsonb NOT NULL CHECK (jsonb_typeof(plan) = 'object'),
  plan_hash text NOT NULL CHECK (plan_hash ~ '^[0-9a-f]{64}$'),
  phase text NOT NULL DEFAULT 'reviewed'
    CHECK (phase IN ('reviewed', 'moving', 'abandoned', 'committed')),
  boundary jsonb,
  committed_at timestamptz,
  CHECK (source_group <> target_group),
  CHECK (plan ->> 'from' = source_group AND plan ->> 'to' = target_group),
  CHECK ((phase = 'committed') = (committed_at IS NOT NULL)),
  CHECK ((phase = 'committed') = (boundary IS NOT NULL)),
  UNIQUE (operation_id, consumer, source_group),
  FOREIGN KEY (consumer, source_group) REFERENCES projection_runs (consumer, group_name),
  FOREIGN KEY (consumer, target_group) REFERENCES projection_runs (consumer, group_name)
);

CREATE UNIQUE INDEX replacement_pending ON projection_replacements (consumer)
WHERE phase IN ('reviewed', 'moving');

CREATE UNIQUE INDEX replacement_once ON projection_replacements (source_group)
WHERE phase = 'committed';

-- Отозванный UUID нельзя использовать отложенной командой старого оператора.
CREATE TABLE search_withdrawals (
  operation_id uuid PRIMARY KEY,
  source_generation text,
  target_generation text NOT NULL,
  operator_name text NOT NULL DEFAULT current_user,
  withdrawn_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE quarantine_cases
  ADD COLUMN replaced_by uuid,
  ADD FOREIGN KEY (replaced_by, consumer, group_name)
    REFERENCES projection_replacements (operation_id, consumer, source_group),
  ADD CHECK (
    replaced_by IS NULL
    OR (
      sent_at IS NULL AND applied_at IS NULL AND reconciled_at IS NULL
      AND reason IN ('WRONG_CHANNEL', 'CONFLICT')
    )
  );

-- Закрывает окно между повторным чтением набора и записью решения.
-- Бизнес-транзакции аукциона не берут эту блокировку.
CREATE FUNCTION serialize_projection_incident() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.consumer), 3);
  RETURN NEW;
END;
$$;

CREATE TRIGGER serialize_projection_incident
BEFORE INSERT ON quarantine_cases
FOR EACH ROW WHEN (NEW.consumer IN ('analytics', 'search'))
EXECUTE FUNCTION serialize_projection_incident();
