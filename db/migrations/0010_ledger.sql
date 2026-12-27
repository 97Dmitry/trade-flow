ALTER TABLE journal_entries
  ADD CONSTRAINT nonzero_line CHECK (signed_amount_minor <> 0),
  ADD CONSTRAINT line_position CHECK (line_no IN (1, 2)),
  ADD CONSTRAINT distinct_accounts UNIQUE (transaction_id, account_id);

ALTER TABLE ledger_accounts
  ADD CONSTRAINT account_owner CHECK (
    (type = 'ISSUANCE') = (owner_id IS NULL)
    AND currency = 'RUB'
  );

CREATE UNIQUE INDEX sole_issuance ON ledger_accounts (type)
WHERE type = 'ISSUANCE';

CREATE OR REPLACE FUNCTION validate_journal_transaction() RETURNS trigger AS $$
DECLARE
  ref uuid;
BEGIN
  IF TG_TABLE_NAME = 'journal_transactions' THEN
    ref := NEW.id;
  ELSE
    ref := NEW.transaction_id;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM journal_entries
    WHERE transaction_id = ref
    HAVING count(*) = 2
      AND sum(signed_amount_minor) = 0
  ) THEN
    RAISE EXCEPTION 'Unbalanced journal transaction %', ref
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER validate_journal_header
AFTER INSERT ON journal_transactions
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION validate_journal_transaction();

CREATE FUNCTION reject_journal_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Immutable ledger'
    USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER immutable_entries
BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW
EXECUTE FUNCTION reject_journal_change();

CREATE TRIGGER immutable_transactions
BEFORE UPDATE OR DELETE ON journal_transactions FOR EACH ROW
EXECUTE FUNCTION reject_journal_change();

CREATE TRIGGER immutable_accounts
BEFORE UPDATE OR DELETE ON ledger_accounts FOR EACH ROW
EXECUTE FUNCTION reject_journal_change();
