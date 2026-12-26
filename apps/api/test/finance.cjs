require('./integration/setup');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { AppDataSource: db } = require('../dist/src/data-source');
function cli(command, status = 0) {
  const child = spawnSync(process.execPath, ['dist/src/tools/cli.js', command], {
    encoding: 'utf8',
  });
  assert.equal(child.status, status, child.stderr);
  return JSON.parse(child.stdout);
}
async function main() {
  await db.initialize();
  try {
    const before = (await db.query('SELECT id FROM journal_transactions')).length;
    const first = cli('demo:seed');
    assert.equal(cli('demo:seed').auctionId, first.auctionId);
    assert.equal((await db.query(`SELECT id FROM journal_transactions`)).length, before + 2);
    const { accounts } = cli('demo:round');
    assert.deepEqual(
      (
        await db.query(
          'SELECT available_minor FROM wallets WHERE org_id=ANY($1) ORDER BY available_minor',
          [accounts.map((x) => x.orgId)],
        )
      ).map((w) => w.available_minor),
      ['0', '15000000', '15000000'],
    );
    assert.equal(cli('ledger:check').ok, true);
    for (const sql of [
      `INSERT INTO journal_transactions(kind,business_ref) VALUES('DEMO_CREDIT','empty')`,
      `UPDATE journal_entries SET signed_amount_minor=1`,
      `DELETE FROM journal_transactions`,
      `DELETE FROM journal_entries`,
      ...[[0, 0], [-100, 99], [-1]].map(
        (amounts) => `WITH tx AS (
        INSERT INTO journal_transactions(kind,business_ref) VALUES('DEMO_CREDIT','invalid') RETURNING id
      ) INSERT INTO journal_entries(transaction_id,account_id,signed_amount_minor,line_no)
        SELECT tx.id,a.id,v.amount,v.n FROM tx,
        (SELECT id,row_number() OVER(ORDER BY id) n FROM ledger_accounts) a
        JOIN (VALUES ${amounts.map((v, i) => `(${v},${i + 1})`).join(',')}) v(amount,n) USING(n)`,
      ),
    ])
      await assert.rejects(db.query(sql), { code: '23514' });
    console.log('FIN-01 FIN-02: повтор seed, выдача, защита журнала и сверка');
    await db.query('UPDATE wallets SET available_minor=available_minor+1 WHERE org_id=$1', [
      accounts[0].orgId,
    ]);
    for (let i = 0; i < 2; i++) assert(cli('ledger:check', 1).discrepancies['FIN-02'] > 0);
    await db.query('UPDATE wallets SET available_minor=available_minor-1 WHERE org_id=$1', [
      accounts[0].orgId,
    ]);
    assert.equal(cli('ledger:check').ok, true);
    console.log('FIN-06: обе сверки обнаружили расхождение на копейку, без исправлений');
  } finally {
    await db.destroy();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
