require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { restartWorker } = require("../failures/restart-worker.test.cjs");
const { api, cli } = require("../../support/apps.cjs");
const { afterRelease } = require("../../support/after-release.cjs");

const { Test } = api("@nestjs/testing");
const { AppModule } = api("./dist/app.module.js");
const { AppDataSource: db } = api("./dist/bootstrap/database.js");
const { TimeService, UnitOfWork } = api("@tradeflow/platform");
const { AuctionCommands, AuctionQueries, CloseAuctionHandler, PlaceBidHandler } =
  api("@tradeflow/auction");
const { AuctionSettlementModule } = api("@tradeflow/auction/nest");
const { LedgerWriter, reconcile } = api("@tradeflow/ledger");
const checkCatalogPhase = require("./catalog-phase.test.cjs");
const {
  PgAuctionReader,
} = require("../../../libs/backend/auction/dist/infrastructure/queries/pg-auction-reader.js");
const { phaseAt } = require("../../../libs/backend/auction/dist/domain/index.js");
const { checkNotificationPlan } = require("../delivery/notification-plan.test.cjs");
const fixture = require("../../../fixtures/auction-golden.json");

async function state() {
  const result = {};

  for (const name of [
    "auctions",
    "bids",
    "holds",
    "wallets",
    "journal_transactions",
    "journal_entries",
    "outbox",
    "notifications",
    "deals",
    "auction_participants",
    "integration_events",
    "event_deliveries",
    "event_sequences",
  ]) {
    result[name] = await db.query(`SELECT * FROM ${name} ORDER BY 1, 2`);
  }

  return result;
}

async function facts(s, lot) {
  const rows = s.integration_events.filter((e) => e.aggregate_id === lot.id);
  const stream = (name) =>
    rows
      .filter((e) => e.stream === name)
      .sort((a, b) => Number(a.stream_seq) - Number(b.stream_seq));
  const auction = stream("auctions");
  const search = stream("search-documents");

  assert.equal(auction.length, lot.bid_count + 1 + Number(lot.status !== "PUBLISHED"));
  assert.equal(search.length, auction.length);
  assert.equal(stream("settlements").length, Number(lot.status === "SOLD"));
  const [info] = await db.query(
    `
      SELECT c.code, o.name
      FROM categories c, organizations o
      WHERE c.id = $1
        AND o.id = $2
    `,
    [lot.category_id, lot.seller_org_id],
  );

  for (const row of rows) {
    const event = row.payload;

    assert.equal(row.event_id, event.eventId);
    assert.equal(row.partition_key, lot.id);
    assert.equal(event.occurredAt, row.occurred_at.toISOString());
    assert.equal(event.aggregateVersion, row.aggregate_version);
    assert.equal(event.auctionId, lot.id);
    assert.equal(
      s.event_deliveries.filter((d) => d.event_id === row.event_id && d.status === "pending")
        .length,
      1,
    );
  }

  for (const [i, row] of auction.entries()) {
    assert.equal(row.stream_seq, String(i + 1));
    assert.equal(search[i].stream_seq, String(i + 1));
    const { snapshot, ...data } = row.payload.data;

    assert.equal(snapshot.categoryCode, info.code);
    assert.equal(snapshot.sellerOrgId, lot.seller_org_id);
    assert.equal(row.aggregate_version, String(i + 2));
    assert.equal(search[i].aggregate_version, row.aggregate_version);
    const doc = search[i].payload.data;
    if (snapshot.status === "PUBLISHED") {
      assert.deepEqual(doc, {
        visible: true,
        document: {
          title: lot.title,
          description: lot.description,
          sellerName: info.name,
          publishedAt: lot.published_at.toISOString(),
          categoryCode: info.code,
          city: lot.city,
          status: snapshot.status,
          startsAt: snapshot.startsAt,
          endsAt: snapshot.endsAt,
          startMinor: lot.start_minor,
          currentMinor: snapshot.currentMinor,
          bidCount: i,
        },
      });
    } else assert.deepEqual(doc, { visible: false });

    if (!i) {
      assert.equal(row.event_type, "AuctionPublished");
      assert.equal(snapshot.currentMinor, null);
      assert.equal(snapshot.bidCount, 0);
      assert.equal(row.payload.occurredAt, lot.published_at.toISOString());
    } else if (i <= lot.bid_count) {
      const bid = s.bids.find((b) => b.auction_id === lot.id && b.ordinal === i);

      assert.equal(row.event_type, "BidAccepted");
      assert.equal(row.business_ref, bid.id);
      assert.equal(snapshot.endsAt, bid.new_ends_at.toISOString());
      assert.equal(snapshot.currentMinor, bid.amount_minor);
      assert.deepEqual(data, {
        bidId: bid.id,
        bidderOrgId: bid.bidder_org_id,
        ordinal: i,
        amountMinor: bid.amount_minor,
        acceptedAt: bid.accepted_at.toISOString(),
        previousEndsAt: bid.previous_ends_at.toISOString(),
      });
    } else if (lot.status === "CANCELLED") assert.equal(row.event_type, "AuctionCancelled");
    else {
      assert.equal(row.event_type, "AuctionClosed");
      assert.equal(data.closedAt, lot.settled_at.toISOString());
      assert.equal(data.winningBidId, lot.leading_bid_id);
    }
  }

  if (lot.status === "SOLD") {
    const deal = s.deals.find((d) => d.auction_id === lot.id);
    const [settled] = stream("settlements");

    assert.equal(settled.business_ref, deal.id);
    assert.deepEqual(settled.payload.data, {
      dealId: deal.id,
      winningBidId: deal.winning_bid_id,
      sellerOrgId: deal.seller_org_id,
      buyerOrgId: deal.buyer_org_id,
      amountMinor: deal.amount_minor,
      settledAt: deal.settled_at.toISOString(),
    });
    assert.equal(settled.payload.occurredAt, deal.settled_at.toISOString());
  }
}

async function main() {
  const round = JSON.parse(
    execFileSync(process.execPath, [cli.resolve("./dist/main.js"), "demo:round"]),
  );
  const { accounts, auctionId } = round;
  const actors = Object.fromEntries(accounts.map((x) => [x.role.toUpperCase(), x]));
  const start = Date.now() - 1e6;
  let t = start;
  const app = await Test.createTestingModule({ imports: [AppModule, AuctionSettlementModule] })
    .overrideProvider(TimeService)
    .useValue({ now: async () => new Date(t) })
    .compile();
  const queries = app.get(AuctionQueries);

  await db.initialize();

  try {
    const auctions = app.get(AuctionCommands),
      worker = app.get(CloseAuctionHandler),
      ledger = app.get(LedgerWriter);
    const command = (kind, body, id = auctionId) =>
      auctions.execute(
        accounts[0].actorId,
        accounts[0].orgId,
        randomUUID(),
        kind === "CREATE_AUCTION" ? { kind, body } : { kind, id, body },
      );
    const publish = await command("PUBLISH_AUCTION", { expectedVersion: 1 });

    assert.equal(publish.status, 200);
    await app.get(UnitOfWork).snapshot((m) => checkCatalogPhase(m, PgAuctionReader, phaseAt));
    for (const k of ["startMinor", "stepMinor", "durationSeconds"])
      assert.equal(publish.body[k], fixture.auction[k]);
    const bid = (actor, amountMinor, key = randomUUID(), id = auctionId) =>
      app
        .get(PlaceBidHandler)
        .placeBid({ ...actors[actor], auctionId: id, amountMinor, idempotencyKey: key });
    const firstKey = randomUUID();
    let first;
    let second;

    for (const step of fixture.steps) {
      t = start + step.atMs;
      const e = step.expect;
      const before = await state();
      let outcome;

      if (step.command === "BID") {
        const key = first ? randomUUID() : firstKey;
        const submit = () => bid(step.actor, step.amountMinor, key);

        if (e.bidCount === 2) {
          const bind = ledger.inTransaction;

          ledger.inTransaction = afterRelease(bind, () => {
            throw new Error("injected between RELEASE and HOLD");
          });

          try {
            await assert.rejects(submit, /injected/);
          } finally {
            ledger.inTransaction = bind;
          }

          assert.deepEqual(await state(), before);
        }

        const copies = !first || (step.actor === "B" && step.amountMinor === "10500000") ? 20 : 1;
        const calls = await Promise.all(Array.from({ length: copies }, submit));
        const result = calls.find((r) => !r.replayed);

        assert.equal(calls.filter((r) => !r.replayed).length, 1);

        for (const call of calls) {
          assert.equal(call.status, result.status);
          assert.deepEqual(call.body, result.body);
        }

        first ??= result.body;
        outcome = result.status === 201 ? "ACCEPTED" : result.body.code;
        if (result.status === 201) {
          assert.equal(result.body.version, e.bidCount + 2);
          assert.equal(result.body.ordinal, e.bidCount);
          assert.equal(result.body.acceptedAt, new Date(t).toISOString());

          if (e.bidCount === 2) {
            assert.equal(copies, 20);
            second = { submit, result };
          }

          if (e.bidCount === 3) {
            const after = await state();

            assert.deepEqual(await second.submit(), { ...second.result, replayed: true });
            assert.deepEqual(await state(), after);
            console.log("TF-CHECK tests/integration/auctions/golden.test.cjs#main:replay");
          }
        } else assert.deepEqual(await state(), before);
        assert.deepEqual(await submit(), { ...result, replayed: true });
        assert.deepEqual((await bid("A", fixture.steps[0].amountMinor, firstKey)).body, first);
      } else {
        const closed = await worker.closeNext();

        if (closed !== false) {
          assert.equal(closed.auctionId, auctionId);
          assert.equal(closed.outcome, "SOLD");
        }

        outcome = closed === false ? "NO_OP" : "SETTLED";
      }

      assert.equal(outcome, e.outcome);
      const s = await state();
      const lot = s.auctions.find((x) => x.id === auctionId);

      await facts(s, lot);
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
    assert.equal(s.holds.filter((x) => x.status === "ACTIVE").length, f.activeHoldCount);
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
        .filter((x) => x.stream === "auction" && x.aggregate_id === auctionId)
        .map((x) => Number(x.version))
        .sort((a, b) => a - b),
      [2, 3, 4, 5, 6],
    );
    const card = await queries.details(auctionId, actors.A.actorId, {
      id: actors.A.orgId,
      role: "OWNER",
    });

    assert.equal(card.participation, "WON");
    assert.deepEqual(
      card.bids.items.map((x) => x.isMine),
      [true, false, true],
    );
    assert(!JSON.stringify(card).includes(actors.B.orgId));
    console.log(
      "BID-03 FIN-02 FIN-03 FIN-04 FIN-05 FAIL-01 IDEM-01: 6 шагов, 8 операций, 16 строк, 1 сделка",
    );
    await checkNotificationPlan(db, auctionId);
    const noDeal = [];

    for (const cancel of [false, true]) {
      const { id } = (
        await command("CREATE_AUCTION", {
          title: "Без предложений",
          description: "Описание для проверки отчёта",
          city: "Москва",
          quantity: 1,
          unit: "шт",
          categoryId: card.categoryId,
          stepMinor: "1",
          startMinor: "1",
          durationSeconds: 120,
        })
      ).body;

      noDeal.push(id);
      assert.equal(
        (await db.query("SELECT event_id FROM integration_events WHERE aggregate_id = $1", [id]))
          .length,
        0,
      );
      assert.equal((await command("PUBLISH_AUCTION", { expectedVersion: 1 }, id)).status, 200);

      if (cancel)
        assert.equal(
          (
            await command(
              "CANCEL_AUCTION",
              { expectedVersion: 2, reason: "Отмена для проверки" },
              id,
            )
          ).status,
          200,
        );
      else {
        t += 120000;
        const closed = await worker.closeNext();

        assert.equal(closed.auctionId, id);
        assert.equal(closed.outcome, "UNSOLD");
      }

      const details = await queries.details(id, accounts[0].actorId, {
        id: accounts[0].orgId,
        role: "OWNER",
      });

      assert.equal(details.status, cancel ? "CANCELLED" : "UNSOLD");
      const checked = await state();

      await facts(
        checked,
        checked.auctions.find((a) => a.id === id),
      );
    }

    console.log("EV-02: 20 копий команды, один BidAccepted; ID, цены и времена сверены с БД");
    await require("../reporting/reports.test.cjs").reports(round, noDeal);
    await db.initialize();
    const { id } = (await command("CREATE_AUCTION", { title: "Новый лот" })).body;

    assert.equal((await command("PUBLISH_AUCTION", { expectedVersion: 1 }, id)).status, 409);
    const edit = () =>
      command(
        "EDIT_AUCTION",
        {
          expectedVersion: 1,
          description: "Описание нового лота для проверки",
          city: "Москва",
          quantity: 1,
          unit: "шт",
          categoryId: card.categoryId,
          stepMinor: "1",
          startMinor: "1",
          durationSeconds: 120,
          startsAt: new Date(t - 1).toISOString(),
        },
        id,
      );

    assert.deepEqual((await Promise.all([edit(), edit()])).map((r) => r.status).sort(), [200, 409]);
    assert.equal(
      (await command("PUBLISH_AUCTION", { expectedVersion: 2 }, id)).body.code,
      "INVALID_SCHEDULE",
    );
    await command("EDIT_AUCTION", { expectedVersion: 2, startsAt: "now" }, id);
    assert.equal((await command("PUBLISH_AUCTION", { expectedVersion: 3 }, id)).status, 200);
    assert.equal(
      (await command("EDIT_AUCTION", { expectedVersion: 4, title: "Иное название" }, id)).status,
      409,
    );
    assert.equal((await queries.listAuctions({ sort: "price_asc" })).items[0].id, id);
    t--;
    assert.equal((await bid("A", "2", undefined, id)).body.code, "NOT_STARTED");
    t++;
    assert.equal((await bid("A", "2", undefined, id)).status, 201);
    t += 119999;
    assert.equal((await bid("B", "4", undefined, id)).status, 201);
    t += 30000;
    assert.equal((await bid("A", "6", undefined, id)).body.code, "BIDDING_CLOSED");
    assert.equal(
      (await queries.details(id, actors.A.actorId, { id: actors.A.orgId, role: "OWNER" })).phase,
      "SETTLING",
    );
    await restartWorker(db, app, id);
    assert.equal((await reconcile()).ok, true);
    console.log("LOT-01 LOT-02: версии, расписание, четыре границы времени и SETTLING");
  } finally {
    await app.close();
    if (db.isInitialized) await db.destroy();
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
