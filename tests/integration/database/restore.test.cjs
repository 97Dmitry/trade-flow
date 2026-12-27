const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");

// Единственная точка внесения ошибки OPS-01. Копия живёт на tmpfs и не имеет сетевого порта на хосте.
async function testCopy() {
  assert.equal(process.env.NODE_ENV, "test");
  const url = new URL(process.env.DATABASE_URL);

  assert.equal(url.protocol, "postgresql:");
  assert.equal(url.host, "restore:5432");
  assert.equal(url.username, "restore_owner");
  assert.equal(url.search + url.hash, "");
  assert.match(url.pathname, /^\/tf_test_[a-f0-9]{16}$/);
  // Compose монтирует только этот файл в apps/cli/test.
  const cli = createRequire(resolve(__dirname, "../../../apps/cli/package.json"));
  const { AppDataSource: db } = cli("@tradeflow/platform");

  await db.initialize();

  try {
    await db.transaction(async (manager) => {
      const [row] = await manager.query(`
        SELECT
          current_database() AS db,
          current_user AS owner,
          (
            SELECT count(*)::int
            FROM journal_transactions
            WHERE kind = 'DEMO_CREDIT'
          ) AS credits,
          (
            SELECT count(*)::int
            FROM wallets
          ) AS wallets
      `);

      assert.deepEqual(row, {
        db: url.pathname.slice(1),
        owner: "restore_owner",
        credits: 2,
        wallets: 3,
      });
      const [, count] = await manager.query(`
        UPDATE wallets
        SET available_minor = available_minor + 1
        WHERE id = (
            SELECT id
            FROM wallets
            ORDER BY id
            LIMIT 1
          )
      `);

      assert.equal(count, 1);
    });
  } finally {
    await db.destroy();
  }
}

testCopy().catch(() => {
  console.error("OPS-01: invalid restored fixture");
  process.exitCode = 1;
});
