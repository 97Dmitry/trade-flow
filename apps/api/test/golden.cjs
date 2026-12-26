require('./integration/setup');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { restartWorker } = require('./restart-worker.cjs');
const { Test } = require('@nestjs/testing');
const { AppModule } = require('../dist/src/app.module');
const { AppDataSource: db } = require('../dist/src/data-source');
const { TimeService } = require('../dist/src/core/services/time.service');
const { AuctionService } = require('../dist/src/auction/services/auction.service');
const { BidService } = require('../dist/src/auction/services/bid.service');
const { AuctionClosingWorker } = require('../dist/src/auction/services/auction-closing.worker');
const { LedgerService } = require('../dist/src/ledger/services/ledger.service');
const { reconcile } = require('../dist/src/tools/services/ledger-check.service');
const fixture = require('../../../fixtures/auction-golden.json');

async function state() {
  const result = {};
  for (const name of [
    'auctions',
    'bids',
    'holds',
    'wallets',
    'journal_transactions',
    'journal_entries',
    'outbox',
    'notifications',
    'deals',
    'auction_participants',
  ]) {
    result[name] = await db.query(`SELECT * FROM ${name} ORDER BY 1`);
  }
  return result;
}
async function main() {
  const round = JSON.parse(execFileSync(process.execPath, ['dist/src/tools/cli.js', 'demo:round']));
  const { accounts, auctionId } = round;
  const actors = Object.fromEntries(accounts.map((x) => [x.role.toUpperCase(), x]));
  const start = Date.now() - 1e6;
  let t = start;
  const { SettlementModule } = require('../dist/src/auction/settlement.module');
  const { AuctionQueries } = require('../dist/src/auction/services/auction.queries');
  const app = await Test.createTestingModule({ imports: [AppModule, SettlementModule] })
    .overrideProvider(TimeService)
    .useValue({ now: async () => new Date(t) })
    .compile();
  const queries = app.get(AuctionQueries);
  await db.initialize();
  try {
    const auctions = app.get(AuctionService),
      worker = app.get(AuctionClosingWorker),
      ledger = app.get(LedgerService);
    const command = (kind, body, id = auctionId) =>
      auctions.execute(
        accounts[0].actorId,
        accounts[0].orgId,
        randomUUID(),
        kind === 'CREATE_AUCTION' ? { kind, body } : { kind, id, body },
      );
    const publish = await command('PUBLISH_AUCTION', { expectedVersion: 1 });
    assert.equal(publish.status, 200);
    for (const k of ['startMinor', 'stepMinor', 'durationSeconds'])
      assert.equal(publish.body[k], fixture.auction[k]);
    const bid = (actor, amountMinor, key = randomUUID(), id = auctionId) =>
      app
        .get(BidService)
        .placeBid({ ...actors[actor], auctionId: id, amountMinor, idempotencyKey: key });
    const firstKey = randomUUID();
    let first;
    for (const step of fixture.steps) {
      t = start + step.atMs;
      const e = step.expect;
      const before = await state();
      let outcome;
      if (step.command === 'BID') {
        const key = first ? randomUUID() : firstKey;
        const submit = () => bid(step.actor, step.amountMinor, key);
        if (e.bidCount === 2) {
          const hold = ledger.hold;
          ledger.hold = async () => {
            throw new Error('injected between RELEASE and HOLD');
          };
          try {
            await assert.rejects(submit, /injected/);
          } finally {
            ledger.hold = hold;
          }
          assert.deepEqual(await state(), before);
        }
        const calls = await Promise.all(Array.from({ length: first ? 1 : 20 }, submit));
        const result = calls.find((r) => !r.replayed);
        assert.equal(calls.filter((r) => !r.replayed).length, 1);
        for (const call of calls) assert.deepEqual(call.body, result.body);
        first ??= result.body;
        outcome = result.status === 201 ? 'ACCEPTED' : result.body.code;
        if (result.status === 201) {
          assert.equal(result.body.version, e.bidCount + 2);
          assert.equal(result.body.ordinal, e.bidCount);
          assert.equal(result.body.acceptedAt, new Date(t).toISOString());
        } else assert.deepEqual(await state(), before);
        assert.deepEqual(await submit(), { ...result, replayed: true });
        assert.deepEqual((await bid('A', fixture.steps[0].amountMinor, firstKey)).body, first);
      } else outcome = (await worker.closeNext()) ? 'SETTLED' : 'NO_OP';
      assert.equal(outcome, e.outcome);
      const s = await state();
      const lot = s.auctions.find((x) => x.id === auctionId);
      assert.equal(lot.status, e.status);
      assert.equal(+lot.ends_at - start, e.endsAtMs);
      assert.equal(lot.bid_count, e.bidCount);
      assert.equal(
        s.bids.find((x) => x.id === lot.leading_bid_id).bidder_org_id,
        actors[e.highestBidder].orgId,
      );
      assert.equal(s.journal_transactions.length, e.journalTransactionCount);
      for (const [role, w] of Object.entries(e.wallets)) {
        const row = s.wallets.find((x) => x.org_id === actors[role].orgId);
        assert.deepEqual([row.available_minor, row.held_minor], [w.availableMinor, w.heldMinor]);
      }
      const report = await reconcile();
      assert.ok(report.ok, JSON.stringify(report));
    }
    const s = await state(),
      f = fixture.final;
    assert.equal(s.deals.length, f.dealCount);
    assert.equal(s.deals[0].buyer_org_id, actors[f.winner].orgId);
    assert.equal(s.deals[0].amount_minor, f.priceMinor);
    assert.equal(s.holds.filter((x) => x.status === 'ACTIVE').length, f.activeHoldCount);
    assert.equal(s.journal_entries.length, f.journalEntryCount);
    assert.equal(
      s.wallets
        .reduce((sum, w) => sum + BigInt(w.available_minor) + BigInt(w.held_minor), 0n)
        .toString(),
      f.totalCompanyFundsMinor,
    );
    for (const [kind, n] of Object.entries(f.transactionsByKind))
      assert.equal(s.journal_transactions.filter((x) => x.kind === kind).length, n);
    assert.deepEqual(
      s.outbox
        .filter((x) => x.stream === 'auction' && x.aggregate_id === auctionId)
        .map((x) => Number(x.version))
        .sort((a, b) => a - b),
      [2, 3, 4, 5, 6],
    );
    const card = await queries.details(auctionId, actors.A.actorId, {
      id: actors.A.orgId,
      role: 'OWNER',
    });
    assert.equal(card.participation, 'WON');
    assert.deepEqual(
      card.bids.items.map((x) => x.isMine),
      [true, false, true],
    );
    assert(!JSON.stringify(card).includes(actors.B.orgId));
    console.log(
      'BID-03 FIN-02 FIN-03 FIN-04 FIN-05 FAIL-01 IDEM-01: 6 шагов, 8 операций, 16 строк, 1 сделка',
    );
    const noDeal = [];
    for (const cancel of [false, true]) {
      const { id } = (
        await command('CREATE_AUCTION', {
          title: 'Без предложений',
          description: 'Описание для проверки отчёта',
          city: 'Москва',
          quantity: 1,
          unit: 'шт',
          categoryId: card.categoryId,
          stepMinor: '1',
          startMinor: '1',
          durationSeconds: 120,
        })
      ).body;
      noDeal.push(id);
      assert.equal((await command('PUBLISH_AUCTION', { expectedVersion: 1 }, id)).status, 200);
      if (cancel)
        assert.equal(
          (
            await command(
              'CANCEL_AUCTION',
              { expectedVersion: 2, reason: 'Отмена для проверки' },
              id,
            )
          ).status,
          200,
        );
      else {
        t += 120000;
        assert.ok(await worker.closeNext());
      }
      assert.equal((await queries.getAuction(id)).status, cancel ? 'CANCELLED' : 'UNSOLD');
    }
    await require('./reports.cjs').reports(round, noDeal);
    await db.initialize();
    const { id } = (await command('CREATE_AUCTION', { title: 'Новый лот' })).body;
    assert.equal((await command('PUBLISH_AUCTION', { expectedVersion: 1 }, id)).status, 409);
    const edit = () =>
      command(
        'EDIT_AUCTION',
        {
          expectedVersion: 1,
          description: 'Описание нового лота для проверки',
          city: 'Москва',
          quantity: 1,
          unit: 'шт',
          categoryId: card.categoryId,
          stepMinor: '1',
          startMinor: '1',
          durationSeconds: 120,
          startsAt: new Date(t - 1).toISOString(),
        },
        id,
      );
    assert.deepEqual((await Promise.all([edit(), edit()])).map((r) => r.status).sort(), [200, 409]);
    assert.equal(
      (await command('PUBLISH_AUCTION', { expectedVersion: 2 }, id)).body.code,
      'INVALID_SCHEDULE',
    );
    await command('EDIT_AUCTION', { expectedVersion: 2, startsAt: 'now' }, id);
    assert.equal((await command('PUBLISH_AUCTION', { expectedVersion: 3 }, id)).status, 200);
    assert.equal(
      (await command('EDIT_AUCTION', { expectedVersion: 4, title: 'Иное название' }, id)).status,
      409,
    );
    assert.equal((await queries.listAuctions({ sort: 'price_asc' })).items[0].id, id);
    t--;
    assert.equal((await bid('A', '2', undefined, id)).body.code, 'NOT_STARTED');
    t++;
    assert.equal((await bid('A', '2', undefined, id)).status, 201);
    t += 119999;
    assert.equal((await bid('B', '4', undefined, id)).status, 201);
    t += 30000;
    assert.equal((await bid('A', '6', undefined, id)).body.code, 'BIDDING_CLOSED');
    assert.equal(
      (await queries.details(id, actors.A.actorId, { id: actors.A.orgId, role: 'OWNER' })).phase,
      'SETTLING',
    );
    await restartWorker(db, app, id);
    assert.equal((await reconcile()).ok, true);
    console.log('LOT-01 LOT-02: версии, расписание, четыре границы времени и SETTLING');
  } finally {
    await app.close();
    if (db.isInitialized) await db.destroy();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
