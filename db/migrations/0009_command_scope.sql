-- У команды создания компании ещё нет идентификатора организации.
ALTER TABLE idempotency_keys
  ALTER COLUMN org_id DROP NOT NULL;

ALTER TABLE idempotency_keys
  ADD CONSTRAINT command_scope CHECK (
    org_id IS NOT NULL
    OR operation = 'CREATE_ORGANIZATION'
  );

CREATE UNIQUE INDEX idempotency_actor_scope ON idempotency_keys (actor_id, operation, key)
WHERE org_id IS NULL;

CREATE UNIQUE INDEX memberships_single_owner ON memberships (org_id)
WHERE role = 'OWNER'
  AND status = 'active';
