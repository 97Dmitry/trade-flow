-- Первая редакция и старые завершённые решения остаются в исходной таблице.
-- Изменять или удалять редакции оператор не вправе.
ALTER TABLE projection_replacements
  ADD COLUMN committed_hash text CHECK (
    committed_hash IS NULL OR (phase = 'committed' AND committed_hash ~ '^[0-9a-f]{64}$')
  );

CREATE TABLE projection_revisions (
  operation_id uuid NOT NULL REFERENCES projection_replacements,
  revision integer NOT NULL CHECK (revision >= 2),
  previous_hash text NOT NULL CHECK (previous_hash ~ '^[0-9a-f]{64}$'),
  plan_hash text NOT NULL CHECK (plan_hash ~ '^[0-9a-f]{64}$' AND plan_hash <> previous_hash),
  plan jsonb NOT NULL CHECK (jsonb_typeof(plan) = 'object'),
  operator_name text NOT NULL DEFAULT current_user,
  planned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (operation_id, revision),
  UNIQUE (operation_id, previous_hash),
  UNIQUE (operation_id, plan_hash)
);

CREATE FUNCTION check_projection_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  original projection_replacements%ROWTYPE;
  prior projection_revisions%ROWTYPE;
BEGIN
  SELECT * INTO STRICT original
  FROM projection_replacements
  WHERE operation_id = NEW.operation_id
  FOR UPDATE;

  SELECT * INTO prior
  FROM projection_revisions
  WHERE operation_id = NEW.operation_id
  ORDER BY revision DESC
  LIMIT 1;

  IF original.consumer <> 'search' OR original.phase <> 'moving'
    OR original.operator_name <> current_user
    OR NEW.operator_name <> original.operator_name
    OR NEW.revision <> coalesce(prior.revision, 1) + 1
    OR NEW.previous_hash <> coalesce(prior.plan_hash, original.plan_hash)
    OR NEW.plan_hash = original.plan_hash
    OR NEW.plan ->> 'id' IS DISTINCT FROM original.operation_id::text
    OR NEW.plan ->> 'from' IS DISTINCT FROM original.source_group
    OR NEW.plan ->> 'to' IS DISTINCT FROM original.target_group
  THEN
    RAISE EXCEPTION 'STALE_REPLACEMENT';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER check_projection_revision
BEFORE INSERT ON projection_revisions
FOR EACH ROW EXECUTE FUNCTION check_projection_revision();

-- Старый оператор не может завершить уже пересмотренную операцию по первому хешу.
CREATE FUNCTION check_committed_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  latest text;
BEGIN
  SELECT plan_hash INTO latest
  FROM projection_revisions
  WHERE operation_id = NEW.operation_id
  ORDER BY revision DESC
  LIMIT 1;

  IF coalesce(NEW.committed_hash, NEW.plan_hash) <> coalesce(latest, NEW.plan_hash)
    OR (OLD.phase = 'committed' AND OLD.committed_hash IS DISTINCT FROM NEW.committed_hash)
  THEN
    RAISE EXCEPTION 'PLAN_CHANGED';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER check_committed_revision
BEFORE UPDATE OF phase, committed_hash ON projection_replacements
FOR EACH ROW WHEN (NEW.phase = 'committed')
EXECUTE FUNCTION check_committed_revision();
