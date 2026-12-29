ALTER TABLE quarantine_cases
  DROP CONSTRAINT quarantine_cases_reason_check,
  ADD CONSTRAINT quarantine_cases_reason_check
    CHECK (reason IN ('INVALID_EVENT', 'UNSUPPORTED_VERSION', 'CONFLICT', 'WRONG_CHANNEL'));

-- Старый Go сохранял INVALID_EVENT даже при неверном пути. Менять причину
-- напрямую оператору нельзя. CHECK из 0020 остаётся в силе.
CREATE FUNCTION classify_legacy_route() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM projection_replacements r
    JOIN integration_events e ON e.event_id = OLD.event_id
    WHERE r.operation_id = NEW.replaced_by
      AND r.operator_name = current_user
      AND r.phase = 'moving'
      AND r.source_group = OLD.group_name
      AND r.plan -> 'cases' @> jsonb_build_array(jsonb_build_object(
        'id', OLD.case_id, 'digest', OLD.digest, 'event', OLD.event_id,
        'recordedReason', OLD.reason, 'reason', 'WRONG_CHANNEL'
      ))
      AND OLD.dlq_at IS NOT NULL
      AND OLD.topic IN ('tradeflow.auctions.v1', 'tradeflow.settlements.v1')
      AND convert_from(OLD.raw_value, 'UTF8')::jsonb = e.payload
      AND (OLD.topic <> 'tradeflow.' || e.stream || '.v1'
        OR OLD.raw_key IS DISTINCT FROM convert_to(e.partition_key::text, 'UTF8'))
  ) THEN
    NEW.reason := 'WRONG_CHANNEL';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER classify_legacy_route
BEFORE UPDATE OF replaced_by ON quarantine_cases
FOR EACH ROW WHEN (
  OLD.consumer = 'analytics' AND OLD.reason = 'INVALID_EVENT'
  AND OLD.replaced_by IS NULL AND NEW.replaced_by IS NOT NULL
)
EXECUTE FUNCTION classify_legacy_route();
