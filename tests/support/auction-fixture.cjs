require("./database.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { api } = require("./apps.cjs");

const { Test } = api("@nestjs/testing");
const { AppModule } = api("./dist/app.module.js");
const { AppDataSource: db } = api("./dist/bootstrap/database.js");
const { TimeService, UnitOfWork } = api("@tradeflow/platform");
const { AuctionCommands, CloseAuctionHandler, PlaceBidHandler } = api("@tradeflow/auction");
const { AuctionSettlementModule } = api("@tradeflow/auction/nest");
const { LedgerWriter, reconcile } = api("@tradeflow/ledger");
const { createDemoCredits } = api("@tradeflow/ledger/cli");
const { TestUnit } = require("./race-barrier.cjs");

async function fixture() {
  const unit = new TestUnit();
  const time = new TimeService();
  let t;
  const app = await Test.createTestingModule({ imports: [AppModule, AuctionSettlementModule] })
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

  const { categoryId } = await one(`
    SELECT id "categoryId"
    FROM categories
    ORDER BY id
    LIMIT 1
  `);
  const ledger = app.get(LedgerWriter),
    auctions = app.get(AuctionCommands);
  const account = (label, amount = "15000000") =>
    unit.run(async (m) => {
      const [{ actorId }] = await m.query(
        `
          INSERT INTO users (email_normalized, password_hash, display_name)
          VALUES ($1, 'disabled', $2)
          RETURNING id "actorId"
        `,
        [randomUUID() + "@example.invalid", label],
      );
      const [{ orgId }] = await m.query(
        `
          INSERT INTO organizations (name)
          VALUES ($1)
          RETURNING id "orgId"
        `,
        [label],
      );

      await m.query(`INSERT INTO memberships (user_id, org_id, role) VALUES ($1, $2, 'OWNER')`, [
        actorId,
        orgId,
      ]);
      await ledger.inTransaction(m).openWallet(orgId);
      if (amount) await createDemoCredits(m).credit(orgId, "test", amount);

      return { actorId, orgId };
    });
  const seller = await account("Продавец", null);
  const command = (cmd) => auctions.execute(seller.actorId, seller.orgId, randomUUID(), cmd);

  const lot = async (startMinor = "10000000", stepMinor = "500000") => {
    const draft = await command({
      kind: "CREATE_AUCTION",
      body: {
        title: "Серверы для торгов",
        description: "Новая партия серверов в сборе",
        city: "Москва",
        quantity: 1,
        unit: "шт",
        durationSeconds: 120,
        categoryId,
        startMinor,
        stepMinor,
      },
    });

    assert.equal(draft.status, 201);
    const result = await command({
      kind: "PUBLISH_AUCTION",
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
    bid: (actor, auctionId, amountMinor = "10000000", idempotencyKey = randomUUID()) =>
      app.get(PlaceBidHandler).placeBid({ ...actor, auctionId, amountMinor, idempotencyKey }),
    cancel: (id) =>
      command({
        kind: "CANCEL_AUCTION",
        id,
        body: { expectedVersion: 2, reason: "Снятие с торгов" },
      }),
    closeNext: async () => Boolean(await app.get(CloseAuctionHandler).closeNext()),
    wallet: (actor) =>
      one("SELECT available_minor, held_minor FROM wallets WHERE org_id = $1", [actor.orgId]),
    inspect: (id) =>
      one(
        `
          SELECT
            a.status,
            a.bid_count,
            a.version,
            b.bidder_org_id leader,
            (
              SELECT count(*)::int
              FROM holds
              WHERE auction_id = a.id
                AND status = 'ACTIVE'
            ) active,
            (
              SELECT count(*)::int
              FROM journal_transactions
              WHERE auction_id = a.id
                AND kind = 'HOLD'
            ) holds,
            (
              SELECT count(*)::int
              FROM deals
              WHERE auction_id = a.id
            ) deals,
            (
              SELECT count(*)::int
              FROM journal_transactions
              WHERE auction_id = a.id
                AND kind = 'SETTLE'
            ) settlements
          FROM auctions a
          LEFT JOIN bids b ON b.id = a.leading_bid_id
          WHERE a.id = $1
        `,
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
