-- Удаление пользователя или организации не должно стирать историю и ссылки аудита.
DO $$
DECLARE
  fk record;
BEGIN
  FOR fk IN
    SELECT
      conrelid::regclass AS relation,
      conname,
      pg_get_constraintdef(oid) AS definition
    FROM pg_constraint
    WHERE contype = 'f'
      AND confdeltype IN ('c', 'n')
      AND connamespace = current_schema()::regnamespace
      AND conrelid IN (
        'sessions'::regclass,
        'memberships'::regclass,
        'invitations'::regclass,
        'wallets'::regclass,
        'journal_entries'::regclass,
        'audit_log'::regclass,
        'idempotency_keys'::regclass,
        'auctions'::regclass,
        'auction_participants'::regclass,
        'bids'::regclass,
        'holds'::regclass,
        'deals'::regclass,
        'notifications'::regclass
      )
  LOOP
    EXECUTE format(
      'ALTER TABLE %s DROP CONSTRAINT %I, ADD CONSTRAINT %I %s',
      fk.relation,
      fk.conname,
      fk.conname,
      regexp_replace(fk.definition, 'ON DELETE (CASCADE|SET NULL)', 'ON DELETE RESTRICT')
    );
  END LOOP;
END
$$;

ALTER TABLE auctions
  ADD CONSTRAINT auction_price_limit CHECK (
    start_minor <= 100000000000000
    AND step_minor <= 100000000000000
    AND (
      published_at IS NULL
      OR start_minor + step_minor <= 100000000000000
    )
  ),
  ADD CONSTRAINT auction_schedule CHECK (
    (
      published_at IS NULL
      AND status IN ('DRAFT', 'CANCELLED')
      AND num_nonnulls(initial_ends_at, ends_at, hard_ends_at) = 0
    )
    OR (
      published_at IS NOT NULL
      AND status <> 'DRAFT'
      AND num_nulls(
        starts_at,
        initial_ends_at,
        ends_at,
        hard_ends_at,
        duration_seconds
      ) = 0
      AND starts_at BETWEEN published_at AND published_at + interval '720 hours'
      AND initial_ends_at = starts_at + duration_seconds * interval '1 second'
      AND hard_ends_at = initial_ends_at + interval '10 minutes'
      AND ends_at BETWEEN initial_ends_at AND hard_ends_at
    )
  ),
  ADD CONSTRAINT auction_outcome CHECK (
    version > 0
    AND (leading_bid_id IS NULL) = (bid_count = 0)
    AND (
      status NOT IN ('DRAFT', 'CANCELLED', 'UNSOLD')
      OR bid_count = 0
    )
    AND (
      status <> 'SOLD'
      OR bid_count > 0
    )
    AND (status = 'CANCELLED') = (cancellation_reason IS NOT NULL)
    AND (status IN ('SOLD', 'UNSOLD')) = (settled_at IS NOT NULL)
    AND (
      settled_at IS NULL
      OR settled_at >= ends_at
    )
  );

ALTER TABLE bids
  ADD CONSTRAINT bid_terms CHECK (
    ordinal > 0
    AND amount_minor <= 100000000000000
    AND accepted_at < previous_ends_at
    AND previous_ends_at <= new_ends_at
  ),
  ADD CONSTRAINT bid_terms_key UNIQUE (id, auction_id, bidder_org_id, amount_minor);

-- Совпадение цены, лота и владельца проверяется даже при записи другим клиентом.
ALTER TABLE wallets
  ADD CONSTRAINT wallet_org_key UNIQUE (id, org_id);

ALTER TABLE holds
  ADD COLUMN bidder_org_id uuid;

UPDATE holds h
SET bidder_org_id = b.bidder_org_id
FROM bids b
WHERE b.id = h.bid_id;

ALTER TABLE holds
  ALTER COLUMN bidder_org_id SET NOT NULL,
  ADD CONSTRAINT hold_wallet_owner
    FOREIGN KEY (wallet_id, bidder_org_id)
    REFERENCES wallets (id, org_id),
  ADD CONSTRAINT hold_bid_terms
    FOREIGN KEY (bid_id, auction_id, bidder_org_id, amount_minor)
    REFERENCES bids (id, auction_id, bidder_org_id, amount_minor),
  ADD CONSTRAINT hold_resolution CHECK ((status = 'ACTIVE') = (resolved_at IS NULL)),
  DROP CONSTRAINT holds_bid_id_fkey,
  DROP CONSTRAINT holds_wallet_id_fkey;

ALTER TABLE ledger_accounts
  ADD FOREIGN KEY (owner_id) REFERENCES organizations (id);

ALTER TABLE journal_transactions
  ADD FOREIGN KEY (auction_id) REFERENCES auctions (id) ON DELETE RESTRICT,
  ADD CONSTRAINT journal_auction CHECK ((kind = 'DEMO_CREDIT') = (auction_id IS NULL)),
  ADD CONSTRAINT settlement_ref CHECK (
    kind <> 'SETTLE'
    OR business_ref = auction_id::text
  );

CREATE UNIQUE INDEX one_settlement ON journal_transactions (auction_id)
WHERE kind = 'SETTLE';

ALTER TABLE deals
  ADD CONSTRAINT different_parties CHECK (seller_org_id <> buyer_org_id),
  ADD CONSTRAINT deal_bid_terms
    FOREIGN KEY (winning_bid_id, auction_id, buyer_org_id, amount_minor)
    REFERENCES bids (id, auction_id, bidder_org_id, amount_minor),
  DROP CONSTRAINT deals_winning_bid_id_fkey;

-- Сначала worker проводит расчёт и записывает сделку, затем переводит лот в SOLD.
-- Проверяем итоговое состояние, а также данные, созданные до этой миграции.
CREATE FUNCTION valid_settlement(lot uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN a.status = 'SOLD' THEN
      d.id IS NOT NULL
      AND t.id IS NOT NULL
      AND a.seller_org_id = d.seller_org_id
      AND a.leading_bid_id = d.winning_bid_id
      AND a.settled_at = d.settled_at
      AND t.id = d.journal_transaction_id
      AND EXISTS (
        SELECT FROM journal_entries e
        JOIN ledger_accounts l ON l.id = e.account_id
        WHERE e.transaction_id = t.id
          AND l.owner_id = d.buyer_org_id
          AND l.type = 'HELD'
          AND e.signed_amount_minor = -d.amount_minor
      )
      AND EXISTS (
        SELECT FROM journal_entries e
        JOIN ledger_accounts l ON l.id = e.account_id
        WHERE e.transaction_id = t.id
          AND l.owner_id = d.seller_org_id
          AND l.type = 'AVAILABLE'
          AND e.signed_amount_minor = d.amount_minor
      )
    ELSE d.id IS NULL AND t.id IS NULL
  END
  FROM auctions a
  LEFT JOIN deals d ON d.auction_id = a.id
  LEFT JOIN journal_transactions t ON t.auction_id = a.id
    AND t.kind = 'SETTLE'
  WHERE a.id = lot
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT FROM (
      SELECT id
      FROM auctions
      WHERE status = 'SOLD'

      UNION

      SELECT auction_id
      FROM deals

      UNION

      SELECT auction_id
      FROM journal_transactions
      WHERE kind = 'SETTLE'
    ) settled
    WHERE valid_settlement(id) IS NOT TRUE
  ) THEN
    RAISE EXCEPTION 'Deal does not match settlement'
      USING ERRCODE = '23514';
  END IF;
END
$$;

CREATE FUNCTION validate_settlement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  lot uuid;
BEGIN
  IF TG_TABLE_NAME = 'auctions' THEN
    lot := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    lot := OLD.auction_id;
  ELSE
    lot := NEW.auction_id;

    IF TG_OP = 'UPDATE'
      AND OLD.auction_id <> lot
      AND valid_settlement(OLD.auction_id) IS NOT TRUE
    THEN
      RAISE EXCEPTION 'Cannot move a settlement'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF valid_settlement(lot) IS NOT TRUE THEN
    RAISE EXCEPTION 'Deal does not match settlement'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END
$$;

CREATE CONSTRAINT TRIGGER settlement_integrity
AFTER INSERT OR UPDATE OR DELETE ON deals
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION validate_settlement();

CREATE CONSTRAINT TRIGGER settlement_posting
AFTER INSERT ON journal_transactions
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind = 'SETTLE')
EXECUTE FUNCTION validate_settlement();

CREATE CONSTRAINT TRIGGER sold_auction
AFTER INSERT ON auctions
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status = 'SOLD')
EXECUTE FUNCTION validate_settlement();

CREATE CONSTRAINT TRIGGER auction_settlement
AFTER UPDATE ON auctions
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (
  NEW.status = 'SOLD'
  OR OLD.status = 'SOLD'
)
EXECUTE FUNCTION validate_settlement();
