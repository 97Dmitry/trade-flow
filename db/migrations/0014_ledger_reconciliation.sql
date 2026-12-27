CREATE TABLE ledger_reconciliations (
  job_name text NOT NULL CHECK (job_name = 'ledger'),
  slot_start timestamptz NOT NULL,
  started_at timestamptz NOT NULL,
  finished_at timestamptz NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('ok', 'mismatch', 'error')),
  version smallint NOT NULL CHECK (version > 0),
  discrepancies jsonb,
  PRIMARY KEY (job_name, slot_start),
  CHECK (slot_start = date_trunc('minute', started_at, 'UTC')),
  CHECK (finished_at >= started_at),
  CHECK ((outcome = 'error') = (discrepancies IS NULL)),
  CHECK (jsonb_typeof(discrepancies) = 'object')
);

CREATE INDEX ledger_reconciliations_clean ON ledger_reconciliations (slot_start DESC)
WHERE outcome = 'ok';

CREATE INDEX ledger_reconciliations_completed ON ledger_reconciliations (slot_start DESC)
WHERE outcome <> 'error';
