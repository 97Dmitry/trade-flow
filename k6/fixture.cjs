// Запускается только в одноразовом контейнере тестового проекта.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { AppDataSource: db } = require('../dist/src/data-source');
const { UnitOfWork } = require('../dist/src/core/services/unit-of-work');
const { TimeService } = require('../dist/src/core/services/time.service');
const { SessionService } = require('../dist/src/auth/services/session.service');
const { LedgerService } = require('../dist/src/ledger/services/ledger.service');
const { reconcile } = require('../dist/src/ledger/reconciliation');

const [, , command, profile] = process.argv;
const sizes = { catalog: [50, 10000], various: [50, 100], hot: [100, 1], closing: [50, 101] };
assert(Object.hasOwn(sizes, profile));
const [buyers, lots] = sizes[profile];
const target = new URL(process.env.DATABASE_URL);
assert.equal(process.env.NODE_ENV, 'test');
assert.match(process.env.TEST_DATABASE, /^tf_test_[a-f0-9]{16}$/);
assert.equal(target.host, 'postgres:5432');
assert.equal(target.pathname, `/${process.env.TEST_DATABASE}`);
assert.equal(target.search, '');

async function seed() {
  const ledger = new LedgerService();
  const sessions = new SessionService(new TimeService());
  const unit = new UnitOfWork();
  const users = await unit.run(async (m) => {
    assert.equal((await m.query('SELECT 1 FROM users LIMIT 1')).length, 0);
    const result = [];
    for (let i = 0; i <= buyers; i++) {
      const actor = randomUUID(),
        org = randomUUID();
      await m.query(
        `INSERT INTO users(id,email_normalized,password_hash,display_name) VALUES ($1,$2,'disabled','Нагрузка')`,
        [actor, `${actor}@example.invalid`],
      );
      await m.query(`INSERT INTO organizations(id,name) VALUES ($1,$2)`, [org, `Компания ${i}`]);
      await m.query(`INSERT INTO memberships(org_id,user_id,role) VALUES ($1,$2,'OWNER')`, [
        org,
        actor,
      ]);
      await ledger.createWalletWithAccounts(m, org, 'RUB');
      if (i) await ledger.credit(m, org, 'test', '15000000');
      result.push({ actor, org });
    }
    return result;
  });
  const [seller, ...traders] = users;
  const accounts = [];
  for (const { actor, org } of traders) {
    const { token, csrfToken } = await sessions.create({ id: actor }, 1);
    accounts.push({ org, token, csrfToken });
  }
  const closing = profile === 'closing';
  const auctions = await unit.run((m) =>
    m.query(
      `WITH slots AS (
    SELECT n, date_trunc('milliseconds',now()) + (CASE WHEN $4 THEN
      CASE WHEN n=101 THEN 57 ELSE 50 END ELSE 600 END)*interval '1 second' deadline
    FROM generate_series(1,$3::int) n
  ), items AS (
    INSERT INTO auctions(seller_org_id,creator_id,title,description,category_id,city,quantity,unit,
      start_minor,step_minor,duration_seconds,status,version,published_at,starts_at,initial_ends_at,ends_at,hard_ends_at)
    SELECT $1,$2,(CASE WHEN n%1000=0 THEN 'Осциллограф ' ELSE 'Ноутбук ' END)||n,
      'Тестовая партия оборудования для торгов', (SELECT id FROM categories ORDER BY id LIMIT 1),
      'Казань',1,'шт',100000,100,$5::int,'PUBLISHED',2,deadline-$5::int*interval '1 second',
      deadline-$5::int*interval '1 second',deadline,deadline,deadline+interval '10 minutes'
    FROM slots RETURNING id, ends_at
  ) SELECT id FROM items ORDER BY ends_at,id LIMIT 100`,
      [seller.org, seller.actor, lots, closing, closing ? 120 : 610],
    ),
  );
  return { profile, accounts, ids: auctions.map((a) => a.id) };
}

async function verify() {
  if (profile === 'closing') {
    const deadline = Date.now() + 75000;
    while ((await db.query("SELECT FROM auctions WHERE status='PUBLISHED' LIMIT 1")).length) {
      assert(Date.now() < deadline, 'Worker timeout');
      await delay(500);
    }
  }
  const result = await reconcile();
  const [summary] = await db.query(`SELECT
    count(*) FILTER(WHERE status='SOLD')::int sold,
    count(*) FILTER(WHERE status='UNSOLD')::int unsold,
    (SELECT count(*)::int FROM journal_transactions WHERE kind='SETTLE') settlements,
    (SELECT count(*)::int FROM holds WHERE status='ACTIVE') holds,
    (SELECT count(*)::int FROM bids) bids,
    count(*) FILTER(WHERE version<>2+bid_count+(status IN ('SOLD','UNSOLD'))::int
      OR bid_count<>(SELECT count(*) FROM bids WHERE auction_id=a.id))::int auction_errors,
    (SELECT count(*)::int FROM wallets w WHERE version<>(SELECT count(DISTINCT e.transaction_id)
      FROM journal_entries e JOIN ledger_accounts l ON e.account_id=l.id WHERE l.owner_id=w.org_id)) wallet_errors
    FROM auctions a`);
  assert(result.ok, JSON.stringify(result.discrepancies));
  assert.equal(result.auctions, lots);
  assert.equal(summary.auction_errors + summary.wallet_errors, 0);
  if (profile === 'hot') {
    assert.equal(summary.holds, 1);
    assert.equal(summary.bids, 1);
  }
  if (profile === 'closing') {
    const [{ lag, single }] = await db.query(`WITH items AS (
      SELECT extract(epoch FROM settled_at-ends_at)*1000 ms,ends_at=max(ends_at) OVER() single FROM auctions
    ) SELECT percentile_disc(.95) WITHIN GROUP (ORDER BY ms) FILTER(WHERE NOT single)::int lag,
        max(ms) FILTER(WHERE single)::int single FROM items`);
    Object.assign(summary, { batchP95Ms: lag, singleMs: single });
    assert.deepEqual([summary.sold, summary.unsold, summary.settlements], [50, 51, 50]);
  }
  if (profile === 'catalog') {
    const plan = await db.query(`EXPLAIN (ANALYZE,BUFFERS) SELECT a.id FROM auctions a
      WHERE a.status='PUBLISHED' AND to_tsvector('russian',coalesce(a.title,'')||' '||coalesce(a.description,''))
      @@ plainto_tsquery('russian','осциллограф') ORDER BY a.ends_at,a.id LIMIT 26`);
    summary.search = plan.map((r) => r['QUERY PLAN']);
  }
  return { ...result, ...summary };
}
async function main() {
  await db.initialize();
  try {
    const [{ name }] = await db.query('SELECT current_database() name');
    assert.equal(name, process.env.TEST_DATABASE);
    assert(['seed', 'verify'].includes(command));
    process.stdout.write(JSON.stringify(await (command === 'seed' ? seed() : verify())));
  } finally {
    await db.destroy();
  }
}
main().catch((error) => {
  console.error(
    error.code ?? error.name,
    error.code === 'ERR_ASSERTION' ? error.message : 'Load fixture failed',
  );
  process.exitCode = 1;
});
