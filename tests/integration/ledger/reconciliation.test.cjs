require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { api, cli: cliApp } = require("../../support/apps.cjs");

const { AppDataSource: db } = api("./dist/bootstrap/database.js");
const { checkPosting } = require("./posting.test.cjs");

function cli(command, status = 0) {
  const child = spawnSync(process.execPath, [cliApp.resolve("./dist/main.js"), command], {
    encoding: "utf8",
  });

  assert.equal(child.status, status, child.stderr);

  return JSON.parse(child.stdout);
}

async function main() {
  await db.initialize();

  try {
    const before = (await db.query("SELECT id FROM journal_transactions")).length;
    const first = cli("demo:seed");

    assert.equal(cli("demo:seed").auctionId, first.auctionId);
    assert.equal((await db.query(`SELECT id FROM journal_transactions`)).length, before + 2);
    const { accounts } = cli("demo:round");

    assert.deepEqual(
      (
        await db.query(
          `
            SELECT available_minor
            FROM wallets
            WHERE org_id = ANY ($1)
            ORDER BY available_minor
          `,
          [accounts.map((x) => x.orgId)],
        )
      ).map((w) => w.available_minor),
      ["0", "15000000", "15000000"],
    );
    assert.equal(cli("ledger:check").ok, true);
    await checkPosting(db);
    console.log("FIN-01 FIN-02: повтор seed, выдача, защита журнала и сверка");
    await db.query("UPDATE wallets SET available_minor = available_minor + 1 WHERE org_id = $1", [
      accounts[0].orgId,
    ]);
    for (let i = 0; i < 2; i++) assert(cli("ledger:check", 1).discrepancies["FIN-02"] > 0);
    await db.query("UPDATE wallets SET available_minor = available_minor - 1 WHERE org_id = $1", [
      accounts[0].orgId,
    ]);
    assert.equal(cli("ledger:check").ok, true);
    console.log("FIN-06: обе сверки обнаружили расхождение на копейку, без исправлений");
    console.log("TF-CHECK tests/integration/ledger/reconciliation.test.cjs#main");
  } finally {
    await db.destroy();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
