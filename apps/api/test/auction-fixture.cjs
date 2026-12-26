require('./integration/setup');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const { AppModule } = require('../dist/src/app.module');
const { AppDataSource: db } = require('../dist/src/data-source');
const { TimeService } = require('../dist/src/core/services/time.service');
const { UnitOfWork } = require('../dist/src/core/services/unit-of-work');
const { AuctionService } = require('../dist/src/auction/services/auction.service');
const { AuctionClosingWorker } = require('../dist/src/auction/services/auction-closing.worker');
const { BidService } = require('../dist/src/auction/services/bid.service');
const { LedgerService } = require('../dist/src/ledger/services/ledger.service');
const { reconcile } = require('../dist/src/tools/services/ledger-check.service');

// Синхронизация именно внутри разных транзакций. Запросы для проверки результатов
// выполняются на зарезервированном соединении, не участвовавшем в гонке.
class TestUnit extends UnitOfWork {
  async run(work) {
    return super.run(async (m) => {
      if (this.gate) await this.gate(m);
      return work(m);
    });
  }
  async race(...commands) {
    const pids = new Set();
    const { promise, resolve, reject } = Promise.withResolvers();
    const timer = setTimeout(() => reject(new Error('Barrier timed out')), 4000);
    this.gate = async (m) => {
      const [{ pid }] = await m.query('SELECT pg_backend_pid() pid');
      pids.add(pid);
      if (pids.size === commands.length) {
        this.gate = null;
        resolve();
      }
      await promise;
    };
    try {
      const done = await Promise.allSettled(commands.map((fn) => Promise.resolve().then(fn)));
      const error = done.find((x) => x.status === 'rejected');
      if (error) throw error.reason;
      assert.equal(pids.size, commands.length);
      return done.map((x) => x.value);
    } finally {
      clearTimeout(timer);
      this.gate = null;
    }
  }
}

async function fixture() {
  const unit = new TestUnit();
  const time = new TimeService();
  let t;
  const { SettlementModule } = require('../dist/src/auction/settlement.module');
  const app = await Test.createTestingModule({ imports: [AppModule, SettlementModule] })
    .overrideProvider(UnitOfWork)
    .useValue(unit)
    .overrideProvider(TimeService)
    .useValue({ now: (m) => (t == null ? time.now(m) : Promise.resolve(new Date(t))) })
    .compile();
  await db.initialize();
  const observer = db.createQueryRunner();
  await observer.connect();
  const rows = (sql, args) => observer.query(sql, args);
  const one = async (sql, args) => {
    const result = await rows(sql, args);
    assert.equal(result.length, 1, sql);
    return result[0];
  };
  const { categoryId } = await one('SELECT id "categoryId" FROM categories ORDER BY id LIMIT 1');
  const ledger = app.get(LedgerService),
    auctions = app.get(AuctionService);
  const account = (label, amount = '15000000') =>
    unit.run(async (m) => {
      const [{ actorId }] = await m.query(
        `INSERT INTO users(email_normalized,password_hash,display_name)
      VALUES ($1,'disabled',$2) RETURNING id "actorId"`,
        [randomUUID() + '@example.invalid', label],
      );
      const [{ orgId }] = await m.query(
        `INSERT INTO organizations(name) VALUES($1) RETURNING id "orgId"`,
        [label],
      );
      await m.query(`INSERT INTO memberships(user_id,org_id,role) VALUES($1,$2,'OWNER')`, [
        actorId,
        orgId,
      ]);
      await ledger.createWalletWithAccounts(m, orgId, 'RUB');
      if (amount) await ledger.credit(m, orgId, 'test', amount);
      return { actorId, orgId };
    });
  const seller = await account('Продавец', null);
  const command = (cmd) => auctions.execute(seller.actorId, seller.orgId, randomUUID(), cmd);
  const lot = async (startMinor = '10000000', stepMinor = '500000') => {
    const draft = await command({
      kind: 'CREATE_AUCTION',
      body: {
        title: 'Серверы для торгов',
        description: 'Новая партия серверов в сборе',
        city: 'Москва',
        quantity: 1,
        unit: 'шт',
        durationSeconds: 120,
        categoryId,
        startMinor,
        stepMinor,
      },
    });
    assert.equal(draft.status, 201);
    const result = await command({
      kind: 'PUBLISH_AUCTION',
      id: draft.body.id,
      body: { expectedVersion: 1 },
    });
    assert.equal(result.status, 200);
    return draft.body.id;
  };
  return {
    unit,
    app,
    ledger,
    seller,
    account,
    lot,
    rows,
    one,
    clock(value) {
      t = value;
    },
    bid: (actor, auctionId, amountMinor = '10000000', idempotencyKey = randomUUID()) =>
      app.get(BidService).placeBid({ ...actor, auctionId, amountMinor, idempotencyKey }),
    cancel: (id) =>
      command({
        kind: 'CANCEL_AUCTION',
        id,
        body: { expectedVersion: 2, reason: 'Снятие с торгов' },
      }),
    closeNext: () => app.get(AuctionClosingWorker).closeNext(),
    wallet: (actor) =>
      one('SELECT available_minor,held_minor FROM wallets WHERE org_id=$1', [actor.orgId]),
    inspect: (id) =>
      one(
        `SELECT a.status,a.bid_count,a.version,b.bidder_org_id leader,
       (SELECT count(*)::int FROM holds WHERE auction_id=a.id AND status='ACTIVE') active,
       (SELECT count(*)::int FROM journal_transactions WHERE auction_id=a.id AND kind='HOLD') holds,
       (SELECT count(*)::int FROM deals WHERE auction_id=a.id) deals,
       (SELECT count(*)::int FROM journal_transactions WHERE auction_id=a.id AND kind='SETTLE') settlements
       FROM auctions a LEFT JOIN bids b ON b.id=a.leading_bid_id WHERE a.id=$1`,
        [id],
      ),
    async verify() {
      const report = await reconcile();
      assert.ok(report.ok, JSON.stringify(report));
    },
    async end() {
      await observer.release();
      await app.close();
      if (db.isInitialized) await db.destroy();
    },
  };
}
module.exports = { db, fixture };
