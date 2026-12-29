require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { fixture } = require("../../support/auction-fixture.cjs");
const { clickhouse } = require("../../support/clickhouse.cjs");
const { broker } = require("../../support/broker.cjs");
const { api, cli } = require("../../support/apps.cjs");
const { until, flush, url } = require("../../support/platform-round.cjs");
const { wrongKey } = require("../../support/analytics-incident.cjs");

const { bootstrapTopics, redrive } = cli("@tradeflow/platform/cli");
const { projectionControl, kafkaProducer } = api("@tradeflow/platform");

async function trade(f, a, b) {
  const now = Date.now() - 300000;

  f.clock(now);
  const lot = await f.lot();

  for (const [sec, actor, amount] of [
    [10, a, "10000000"],
    [40, b, "10500000"],
    [112, a, "11000000"],
  ]) {
    f.clock(now + sec * 1000);
    assert.equal((await f.bid(actor, lot, amount)).status, 201);
  }

  f.clock(now + 143000);
  assert.equal(await f.closeNext(), true);
  await f.verify();
  const events = (
    await f.rows(
      `
        SELECT payload
        FROM integration_events
        WHERE aggregate_id = $1
          AND stream IN ('auctions', 'settlements')
        ORDER BY aggregate_version, stream
      `,
      [lot],
    )
  ).map((r) => r.payload);

  assert.equal(events.length, 6);

  return {
    lot,
    events,
    deal: events.find((e) => e.eventType === "DealSettled"),
    bids: events.filter((e) => e.eventType === "BidAccepted"),
  };
}

function summary(ch, org, g = "g0001", from = "2000-01-01T00:00:00Z", to = "2099-01-01T00:00:00Z") {
  return ch.control(g, "summary", [org.orgId, from, to]);
}

async function golden(ch, f, a, b, first) {
  const { lot, deal } = first;
  const state = ch.control("g0001", "inspect");
  const bids = await f.rows(
    `
      SELECT id
      FROM bids
      WHERE auction_id = $1
      ORDER BY ordinal
    `,
    [lot],
  );

  assert.deepEqual(
    state.bids.map((r) => r.id),
    bids.map((r) => r.id),
  );
  const sale = await f.one(
    `
      SELECT id, winning_bid_id, seller_org_id, buyer_org_id, amount_minor, settled_at
      FROM deals
      WHERE auction_id = $1
    `,
    [lot],
  );

  assert.deepEqual(state.deals, [
    {
      id: sale.id,
      auctionId: lot,
      winningBidId: sale.winning_bid_id,
      sellerOrgId: sale.seller_org_id,
      buyerOrgId: sale.buyer_org_id,
      amountMinor: sale.amount_minor,
      settledAt: String(sale.settled_at.getTime()),
    },
  ]);
  assert.equal(state.deals[0].id, deal.data.dealId);
  const winner = summary(ch, a),
    loser = summary(ch, b),
    seller = summary(ch, f.seller);

  assert.deepEqual(winner.purchases, { count: 1, sumMinor: "11000000" });
  assert.deepEqual(seller.sales, winner.purchases);
  assert.deepEqual(
    [winner, loser, seller].map((r) => [r.wonLots, r.participatedSoldLots, r.winRatePercent]),
    [
      [1, 1, 100],
      [0, 1, 0],
      [0, 0, null],
    ],
  );
  console.log("AN-01: 3 bids, 1 deal, 11000000, 100/0/null", sale.id);
}

async function restart(ch, k, first) {
  const crash = ch.consumer(k, "g0001", true);

  try {
    assert.match(await crash.inserted, /INSERTED/);
  } finally {
    crash.child.kill("SIGKILL");
  }

  assert.deepEqual(await crash.end, [null, "SIGKILL"]);
  const interrupted = ch.control("g0001", "inspect");

  assert(interrupted.rows > 0, "До аварии не записан ни один факт");
  const c = ch.consumer(k, "g0001");

  try {
    await until(
      () => {
        const r = ch.control("g0001", "inspect");

        return r.rows > 6 && r.bids.length === 3 && r.deals.length === 1;
      },
      "consumer replay",
      45000,
    );
    ch.control("g0001", "import", [], { events: first.events });
    const state = ch.control("g0001", "inspect");

    assert.ok(state.rows > 12);
    assert.equal(state.bids.length, 3);
    assert.equal(state.deals.length, 1);
    console.log("AN-02: physical rows after crash and archive", state.rows);
  } finally {
    await c.stop();
  }
}

function reorder(ch, first, second, buyer) {
  const { deal, events, bids, lot } = first;
  const put = (part) => ch.control("g0002", "import", [], part);

  put({ events: [deal] });
  const early = ch.control("g0002", "inspect");

  assert.equal(early.deals.length, 1);
  assert.equal(early.bids.length, 0);
  assert.equal(early.gaps, 1);
  put({ events: events.toReversed() });
  put({ events: [bids[0]] });
  const closed = events.find((e) => e.eventType === "AuctionClosed");
  const baseline = {
    auctionId: lot,
    version: closed.aggregateVersion,
    snapshot: closed.data.snapshot,
    unavailable: ["transitionHistory"],
    bids: bids.map((e) => ({ ...e.data, endsAt: e.data.snapshot.endsAt, previousEndsAt: null })),
    deals: [deal.data],
  };

  put({ baseline: [baseline] });
  const after = ch.control("g0002", "inspect");

  assert.equal(after.gaps, 0);
  assert.equal(after.bids.length, 3);
  assert.equal(after.deals.length, 1);
  assert.deepEqual(after.lots, [
    {
      id: lot,
      status: "SOLD",
      version: closed.aggregateVersion,
      categoryCode: closed.data.snapshot.categoryCode,
    },
  ]);

  const check = (expected) => {
    const report = summary(ch, buyer, "g0002");

    assert.deepEqual(report.purchases, { count: 2, sumMinor: "22000000" });
    assert.equal(report.winRatePercent, expected);
  };

  put({ events: [second.deal] });
  check(null);
  // Доля формально 2/2, но пропущено участие проигравшей компании.
  put({ events: second.events.filter((e) => e !== second.bids[1]) });
  assert.ok(ch.control("g0002", "inspect").gaps > 0);
  check(null);
  put({ events: [second.bids[1]] });
  check(100);
  put({ events: second.events, baseline: [baseline] });
  check(100);
  assert.equal(ch.control("g0002", "inspect").gaps, 0);
  console.log("AN-04: two settlements, missing bid, recovery and replay");
}

function conflicts(ch, first, second, seller) {
  const put = (events) => ch.control("g0001", "import", [], { events });

  put(second.events);
  const alias = structuredClone(first.deal);

  alias.eventId = randomUUID();
  put([alias]);
  assert.deepEqual(summary(ch, seller).sales, { count: 2, sumMinor: "22000000" });
  alias.eventId = randomUUID();
  alias.data.amountMinor = "12000000";
  put([alias]);
  const state = ch.control("g0001", "inspect");

  assert.ok(state.conflicts > 0);
  assert.equal(state.deals.length, 1);
  assert.throws(() => ch.control("g0001", "verify"));
  console.log("AN-03: equal prices counted twice, conflict rejected");
}

async function incident(ch, k, f, first) {
  const secret = randomUUID() + randomUUID();
  const gateway = await projectionControl(
    url("relay"),
    [{ url: url("analytics"), auth: k.auth("analytics"), secret }],
    "127.0.0.1",
    0,
  );
  const c = ch.consumer(k, "g0001", false, {
    PROJECTION_URL: gateway.address,
    PROJECTION_KEY: secret,
  });
  const producer = kafkaProducer(k.auth("relay"));

  try {
    assert.equal(
      (await fetch(gateway.address + "/analytics/status", { method: "POST" })).status,
      401,
    );
    const event = first.deal;

    await producer.send({
      messages: [
        {
          topic: "tradeflow.settlements.v1",
          key: Buffer.from(event.auctionId),
          value: Buffer.from(JSON.stringify({ ...event, schemaVersion: 88 })),
        },
      ],
    });
    const cases = () =>
      f.rows(
        `
          SELECT case_id, dlq_at, applied_at, reason
          FROM quarantine_cases
          WHERE event_id = $1
        `,
        [event.eventId],
      );

    await until(async () => Boolean((await cases())[0]?.dlq_at), "analytics DLQ", 50000);
    const [{ case_id }] = await cases();
    const run = (action) => redrive(url("operator"), k.auth("operator"), case_id, action);

    assert.equal((await run("dry-run")).group, "tf.local.analytics.g0001");
    await run("apply");
    await until(async () => Boolean((await cases())[0].applied_at), "analytics recovery");
    assert.equal((await cases()).length, 1);
    const state = ch.control("g0001", "inspect");

    assert.equal(state.deals.length, 1);
    assert.equal(state.conflicts + state.gaps, 0);
    await run("reconcile");
    await wrongKey(k, f, event, "tf.local.analytics.g0001");
    assert.equal((await cases()).find((q) => q.case_id === case_id).reason, "UNSUPPORTED_VERSION");
    console.log("TF-CHECK tests/support/analytics-incident.cjs#wrongKey");
    console.log("AN-02: invalid schema quarantined, targeted replay, one canonical deal");
  } finally {
    await c.stop();
    await Promise.all([producer.close(true), gateway.close()]);
  }
}

async function main() {
  const ch = await clickhouse(process.env.TF_RUN);

  try {
    for (const g of ["g0001", "g0002"]) {
      ch.control(g, "migrate");
      ch.control(g, "migrate");
    }

    assert.throws(() => ch.control("g0001", "inspect", [], undefined, "writer"));
    const k = await broker(process.env.TF_RUN);

    try {
      await bootstrapTopics(k.auth("ddl"));
      const f = await fixture();

      try {
        const a = await f.account("А", "30000000"),
          b = await f.account("Б");
        const first = await trade(f, a, b);

        await flush(k);
        await restart(ch, k, first);
        await golden(ch, f, a, b, first);
        await incident(ch, k, f, first);
        const second = await trade(f, a, b);

        reorder(ch, first, second, a);
        conflicts(ch, first, second, f.seller);
      } finally {
        await f.end();
      }
    } finally {
      k.close();
    }
  } finally {
    ch.close();
  }

  for (const name of ["golden", "restart", "reorder", "conflicts", "incident"])
    console.log(`TF-CHECK tests/integration/analytics/analytics.test.cjs#${name}`);
}

main().catch((e) => {
  console.error(e.stderr?.toString().slice(-800) ?? e);
  process.exitCode = 1;
});
