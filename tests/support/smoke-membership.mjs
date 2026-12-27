import assert from "node:assert/strict";

// Публичный API не позволяет сменить владельца. Только для двух участников
// свежей синтетической компании, созданной внутри текущего smoke-теста.
export function ownerFixture(compose, project) {
  assert.match(project, /^tf_smoke_[a-f0-9]{16}$/);

  return ({ companyId, ownerId, managerId, suffix }, restore = false) => {
    for (const id of [companyId, ownerId, managerId])
      assert.match(id, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
    assert.match(suffix, /^[a-f0-9]{8}$/);
    const from = restore ? managerId : ownerId;
    const to = restore ? ownerId : managerId;
    const sql = `
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM organizations
          WHERE id = '${companyId}'
            AND name = 'F6 ${suffix}'
            AND created_at > now() - interval '10 min'
        ) OR (
          SELECT count(*)
          FROM memberships
          WHERE org_id = '${companyId}'
        ) <> 2 THEN
          RAISE EXCEPTION 'Unexpected organization';
        END IF;

        UPDATE memberships
        SET role = '${restore ? "MANAGER" : "TRADER"}'
        WHERE org_id = '${companyId}'
          AND user_id = '${from}'
          AND role = 'OWNER'
          AND status = 'active';
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Missing owner';
        END IF;

        UPDATE memberships
        SET role = 'OWNER'
        WHERE org_id = '${companyId}'
          AND user_id = '${to}'
          AND role = '${restore ? "TRADER" : "MANAGER"}'
          AND status = 'active';
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Missing participant';
        END IF;
      END
      $$
    `;

    compose(
      "exec",
      "-T",
      "postgres",
      "psql",
      "-X",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "tradeflow_app",
      "-d",
      "tradeflow",
      "-c",
      sql,
    );
  };
}
