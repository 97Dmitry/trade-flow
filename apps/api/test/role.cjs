const assert = require('node:assert/strict');
const { AppDataSource: db } = require('../dist/src/data-source');

async function verify() {
  await db.initialize();
  try {
    const [role] = await db.query(`SELECT current_user AS name,
      rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls
        OR has_schema_privilege('public', 'CREATE')
        OR has_table_privilege('journal_entries','DELETE,UPDATE,TRUNCATE')
        OR has_table_privilege('audit_log','DELETE,UPDATE,TRUNCATE')
        OR has_table_privilege('schema_migrations','INSERT,DELETE,UPDATE,TRUNCATE')
        OR pg_has_role('tradeflow','MEMBER') AS elevated,
      has_table_privilege('bids','INSERT') AND has_table_privilege('wallets','SELECT') AS trading
      FROM pg_roles WHERE rolname=current_user`);
    assert.deepEqual(role, { name: 'tradeflow_app', elevated: false, trading: true });
  } finally {
    await db.destroy();
  }
}
verify().catch(() => {
  console.error('Unexpected application database permissions');
  process.exitCode = 1;
});
