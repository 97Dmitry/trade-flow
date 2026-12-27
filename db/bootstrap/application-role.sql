-- Только для локального кластера TradeFlow. Выполняет migrate после применения схемы.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_roles
    WHERE rolname = 'tradeflow_app'
  ) THEN
    EXECUTE format(
      'CREATE ROLE tradeflow_app LOGIN PASSWORD %L',
      current_setting('tradeflow.bootstrap_password')
    );
  ELSIF EXISTS (
    SELECT FROM pg_roles
    WHERE rolname = 'tradeflow_app'
      AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication)
  ) OR pg_has_role('tradeflow_app', current_user, 'MEMBER') THEN
    RAISE EXCEPTION 'Unexpected privileges for tradeflow_app';
  END IF;
END
$$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO tradeflow_app;
GRANT SELECT ON categories TO tradeflow_app;

GRANT SELECT, INSERT ON
  users,
  sessions,
  organizations,
  memberships,
  invitations,
  wallets,
  ledger_accounts,
  journal_transactions,
  journal_entries,
  audit_log,
  idempotency_keys,
  auctions,
  auction_participants,
  bids,
  holds,
  deals,
  outbox,
  notifications
TO tradeflow_app;

GRANT UPDATE ON auctions, idempotency_keys TO tradeflow_app;
GRANT UPDATE (revoked_at) ON sessions TO tradeflow_app;

-- FOR SHARE требует UPDATE хотя бы на один столбец.
GRANT UPDATE (updated_at) ON organizations TO tradeflow_app;
GRANT UPDATE (role, status, updated_at) ON memberships TO tradeflow_app;
GRANT UPDATE (accepted_at, revoked_at) ON invitations TO tradeflow_app;
GRANT UPDATE (available_minor, held_minor, version, updated_at) ON wallets TO tradeflow_app;
GRANT UPDATE (status, resolved_at) ON holds TO tradeflow_app;

GRANT UPDATE (
  lease_token,
  lease_until,
  attempts,
  next_attempt_at,
  published_at,
  last_error
) ON outbox TO tradeflow_app;

GRANT UPDATE (read_at) ON notifications TO tradeflow_app;
GRANT SELECT, INSERT, DELETE ON ledger_reconciliations TO tradeflow_app;
GRANT SELECT, INSERT ON integration_events, event_sequences TO tradeflow_app;
GRANT UPDATE (last_seq) ON event_sequences TO tradeflow_app;
GRANT SELECT, INSERT (event_id) ON event_deliveries TO tradeflow_app;
