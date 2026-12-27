const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");

async function verify() {
  const url = new URL(process.env.DATABASE_URL);

  assert.equal(url.protocol, "postgresql:");
  assert.equal(url.host, "postgres:5432");
  assert.equal(url.username, "tradeflow_app");
  assert.equal(url.pathname, "/tradeflow");
  assert.equal(url.search + url.hash, "");
  // Compose монтирует только этот файл в apps/cli/test.
  const cli = createRequire(resolve(__dirname, "../../../apps/cli/package.json"));
  const { AppDataSource: db } = cli("@tradeflow/platform");

  await db.initialize();

  try {
    const [role] = await db.query(`
      SELECT
        current_user AS name,
        rolsuper
        OR rolcreaterole
        OR rolcreatedb
        OR rolbypassrls
        OR has_schema_privilege('public', 'CREATE')
        OR has_table_privilege('journal_entries', 'DELETE,UPDATE,TRUNCATE')
        OR has_table_privilege('audit_log', 'DELETE,UPDATE,TRUNCATE')
        OR has_table_privilege('integration_events', 'DELETE,UPDATE,TRUNCATE')
        OR has_any_column_privilege('event_deliveries', 'UPDATE')
        OR has_table_privilege('schema_migrations', 'INSERT,DELETE,UPDATE,TRUNCATE')
        OR pg_has_role('tradeflow', 'MEMBER') AS elevated,
        has_table_privilege('bids', 'INSERT')
        AND has_table_privilege('wallets', 'SELECT')
        AND has_table_privilege('integration_events', 'INSERT')
        AND has_column_privilege('event_deliveries', 'event_id', 'INSERT') AS trading
      FROM pg_roles
      WHERE rolname = current_user
    `);

    assert.deepEqual(role, { name: "tradeflow_app", elevated: false, trading: true });
    console.log("TF-CHECK tests/integration/database/role.test.cjs#verify");
  } finally {
    await db.destroy();
  }
}

verify().catch(() => {
  console.error("Unexpected application database permissions");
  process.exitCode = 1;
});
