-- Создаётся только явным локальным мигратором. Имена ролей фиксированы.
DO $$
DECLARE
  role_name text;
  credential text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['tf_relay','tf_operator','tf_search','tf_analytics','tf_notifications'] LOOP
    credential := current_setting('tradeflow.'||role_name);
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L',role_name,credential);
    ELSIF EXISTS(SELECT FROM pg_roles WHERE rolname=role_name
                 AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication))
       OR EXISTS (SELECT FROM pg_auth_members WHERE member=role_name::regrole) THEN
      RAISE EXCEPTION 'Unsafe existing integration role %',role_name;
    END IF;
  END LOOP;
END $$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO tf_relay,tf_operator,tf_analytics,tf_notifications,tf_search;
GRANT SELECT ON integration_events,event_deliveries TO tf_relay,tf_operator;
GRANT UPDATE(status,lease_token,lease_until,attempts,next_attempt_at,last_error_code,
             published_at,kafka_partition,kafka_offset) ON event_deliveries TO tf_relay;
