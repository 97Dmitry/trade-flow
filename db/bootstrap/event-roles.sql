-- Создаётся только явным локальным мигратором. Имена ролей фиксированы.
DO $$
DECLARE
  role_name text;
  credential text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY[
    'tf_relay',
    'tf_operator',
    'tf_search',
    'tf_analytics',
    'tf_notifications'
  ] LOOP
    credential := current_setting('tradeflow.' || role_name);

    IF NOT EXISTS (
      SELECT FROM pg_roles
      WHERE rolname = role_name
    ) THEN
      EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', role_name, credential);
    ELSIF EXISTS (
      SELECT FROM pg_roles
      WHERE rolname = role_name
        AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication)
    ) OR EXISTS (
      SELECT FROM pg_auth_members
      WHERE member = role_name::regrole
    ) THEN
      RAISE EXCEPTION 'Unsafe existing integration role %', role_name;
    END IF;
  END LOOP;
END
$$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public
TO tf_relay, tf_operator, tf_analytics, tf_notifications, tf_search;

GRANT SELECT ON integration_events, event_deliveries TO tf_relay, tf_operator;
GRANT UPDATE (
  status,
  lease_token,
  lease_until,
  attempts,
  next_attempt_at,
  last_error_code,
  published_at,
  kafka_partition,
  kafka_offset
) ON event_deliveries TO tf_relay;

GRANT SELECT ON
  categories,
  auctions,
  organizations,
  bids,
  deals,
  event_sequences,
  schema_migrations
TO tf_operator;

GRANT SELECT (auction_id, org_id) ON auction_participants TO tf_operator;
GRANT SELECT (stream, aggregate_id, version, occurred_at, payload) ON outbox TO tf_operator;
GRANT SELECT, INSERT, UPDATE ON projection_runs TO tf_operator;
GRANT SELECT, INSERT ON projection_checks, projection_progress TO tf_operator;
GRANT SELECT,
  INSERT (operation_id, consumer, source_group, target_group, plan, plan_hash),
  UPDATE (phase, boundary, committed_at, committed_hash)
ON projection_replacements TO tf_operator;
GRANT SELECT, INSERT (operation_id, revision, previous_hash, plan_hash, plan)
ON projection_revisions TO tf_operator;
GRANT SELECT, INSERT ON search_withdrawals TO tf_operator;
GRANT SELECT, UPDATE (applied_until) ON projection_progress TO tf_analytics, tf_search;
GRANT SELECT, INSERT, UPDATE (phase, boundary, updated_at) ON search_switches TO tf_operator;
GRANT SELECT (phase) ON search_switches TO tf_search;
GRANT SELECT, UPDATE (sent_at, reconciled_at, replaced_by) ON quarantine_cases TO tf_operator;
GRANT SELECT, INSERT ON quarantine_audit TO tf_operator;

GRANT SELECT ON projection_runs TO tf_analytics, tf_notifications, tf_search;
GRANT SELECT,
  INSERT (
    case_id,
    consumer,
    group_name,
    topic,
    topic_id,
    partition_no,
    record_offset,
    event_id,
    raw_key,
    raw_value,
    raw_headers,
    digest,
    reason
  ),
  UPDATE (dlq_at, applied_at)
ON quarantine_cases
TO tf_analytics, tf_notifications, tf_search;
