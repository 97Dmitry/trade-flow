-- Записи не удаляются: повтор старого UUID после A → B → A недопустим.
CREATE TABLE search_switches (
  ordinal bigint PRIMARY KEY CHECK (ordinal > 0),
  operation_id uuid NOT NULL UNIQUE,
  source_generation text,
  target_generation text NOT NULL,
  expected_alias text,
  boundary jsonb NOT NULL CHECK (jsonb_typeof(boundary) = 'array'),
  phase text NOT NULL CHECK (phase IN ('moving', 'repairing', 'committed')),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((source_generation IS NULL) = (expected_alias IS NULL)),
  CHECK (source_generation IS DISTINCT FROM target_generation)
);

CREATE UNIQUE INDEX search_switch_pending ON search_switches ((true))
WHERE phase <> 'committed';
