const { round } = require("../../support/platform-round.cjs");
const { clickhouse } = require("../../support/clickhouse.cjs");
const { api } = require("../../support/apps.cjs");
const assert = require("node:assert/strict");
const { randomUUID, randomInt } = require("node:crypto");

const iso = (t) => new Date(t).toISOString();
const period = (a, b) => new URLSearchParams({ from: iso(a), to: iso(b) }).toString();

async function controlledSale(f) {
  for (const [t, n, m] of [
    [10, 1, "10000000"],
    [40, 2, "10500000"],
    [112, 1, "11000000"],
  ]) {
    f.clock(f.start + t * 1000);
    await f.bid(n, m);
  }

  f.clock(f.start + 143000);
  assert.ok(await f.closeNext());
  const events = (
    await f.rows(
      `
        SELECT payload
        FROM integration_events
        WHERE stream IN ('auctions', 'settlements')
          AND aggregate_id = $1
        ORDER BY aggregate_version, stream
      `,
      [f.auctionId],
    )
  ).map((r) => r.payload);

  assert.equal(events.length, 6);

  return events;
}

async function reports(f, events, origin) {
  const settled = Date.parse(events.find((e) => e.eventType === "DealSettled").data.settledAt);
  const q = period(settled, settled + 1);
  const path = "/analytics/summary?" + q;

  assert.equal((await fetch(origin + path)).status, 401);

  for (const [who, rate] of [
    [0, null],
    [1, 100],
    [2, 0],
  ]) {
    const { data, meta } = await f.request(who, path);

    assert.equal(meta.generation, "g0001");
    assert.equal(meta.freshness, "unknown");
    assert.equal(data.participatedSoldLots, who === 0 ? 0 : 1);
    assert.equal(data.winRatePercent, rate);
    const pg = await f.request(who, "/reports/summary?" + q);

    assert.deepEqual(
      [data.sales, data.purchases, data.winRatePercent],
      [pg.sales, pg.purchases, pg.winRatePercent],
    );
    assert.ok(!("activeHoldsMinor" in data));
    const before = await f.request(who, "/analytics/summary?" + period(f.start, settled));

    assert.equal(before.data.purchases.count + before.data.sales.count, 0);
  }

  const turnover = await f.request(
    0,
    "/analytics/turnover?" + q + "&bucket=month&side=sell&groupBy=category",
  );

  assert.equal(turnover.data.items[0].sumMinor, "11000000");
  assert.ok(turnover.data.items[0].category);
  const history = `/analytics/auctions/${f.auctionId}/price-history`;
  const page = await f.request(2, history + "?limit=2");

  assert.deepEqual(
    page.data.items.map((r) => r.amountMinor),
    ["10000000", "10500000"],
  );
  assert.equal(page.data.nextCursor, "2");
  assert.ok(!JSON.stringify(page).includes(f.accounts[1].orgId));
  const last = await f.request(0, history + "?cursor=2");

  assert.equal(last.data.items[0].ordinal, 3);
  assert.equal(last.data.nextCursor, null);
  await f.request(0, `/analytics/auctions/${randomUUID()}/price-history`, "GET", null, 404);
  await f.request(0, path, "GET", null, 404, { "x-organization-id": f.accounts[1].orgId });
  for (const bad of [
    path + "&orgId=" + f.accounts[0].orgId,
    history + "?limit=101",
    history + "?cursor=-2",
    "/analytics/summary",
    "/analytics/summary?from=2026-04-05&to=2026-04-06",
    "/analytics/summary?" + period(0, 367 * 86400000),
  ])
    await f.request(0, bad, "GET", null, 400);
  const signed = await f.request(1, path, "GET", null, 200, {
    authorization: "Bearer forged",
    "x-internal-org-id": f.accounts[0].orgId,
  });

  assert.equal(signed.data.sales.count, 0);
  console.log("AN-05: exact period, prior bid, owner, seller, loser, scope, cursor");
}

async function activity(f) {
  const p = "/analytics/activity?" + period(f.start, f.start + 180000);
  const { data } = await f.request(0, p);

  assert.deepEqual(data.seller, {
    bids: 3,
    lots: 1,
    participants: 2,
    extendedLots: 1,
    nearDeadline: 1,
    known: 3,
    missing: 0,
    nearDeadlinePercent: 33.33,
    distribution: [{ bids: 3, lots: 1 }],
  });
  const buyer = await f.request(1, p);

  assert.equal(
    buyer.data.buyer.hours.reduce((total, row) => total + row.bids, 0),
    2,
  );
  assert.equal(buyer.data.buyer.lots, 1);
  assert.ok(!JSON.stringify(data).includes(f.accounts[1].orgId));
  console.log("AN-08: last 30 s 1/3, extension 1, unique companies 2");
}

async function partial(f, ch, events) {
  const end = events.find((e) => e.eventType === "AuctionClosed");
  const bids = events
    .filter((e) => e.eventType === "BidAccepted")
    .map((e) => ({ ...e.data, endsAt: e.data.snapshot.endsAt, previousEndsAt: null }));

  ch.control("g0001", "import", [], {
    baseline: [
      {
        auctionId: f.auctionId,
        version: end.aggregateVersion,
        snapshot: end.data.snapshot,
        unavailable: ["previousEndsAt"],
        bids,
        deals: [events.find((e) => e.eventType === "DealSettled").data],
      },
    ],
  });
  const { data, meta } = await f.request(
    0,
    "/analytics/activity?" + period(f.start, f.start + 180000),
  );

  assert.equal(data.seller.known, 0);
  assert.equal(data.seller.missing, 3);
  assert.equal(data.seller.nearDeadlinePercent, null);
  assert.equal(meta.freshness, "incomplete");
  assert.ok(meta.gaps.includes("MISSING_DEADLINE"));
  console.log("AN-08: previous deadlines unavailable for 3/3, percentage null");
}

async function outage(f, ch) {
  const p = period(f.start, f.start + 180000);
  const path = "/analytics/summary?" + p;
  const categoryId = (await f.rows("SELECT id FROM categories LIMIT 1"))[0].id;
  const lot = await f.request(
    0,
    "/auctions",
    "POST",
    {
      title: "Проверка доступности сервиса",
      description: "Тестовая партия на время остановки базы",
      categoryId,
      city: "Москва",
      unit: "шт",
      quantity: 1,
      durationSeconds: 120,
      startMinor: "10000",
      stepMinor: "500",
      startsAt: "now",
    },
    201,
  );

  await f.request(0, `/auctions/${lot.id}/publish`, "POST", { expectedVersion: 1 });
  ch.manage("pause");

  try {
    const delayed = f.request(1, path, "GET", null, 503);

    await f.request(1, `/auctions/${lot.id}/bids`, "POST", { amountMinor: "10000" }, 201);
    const pg = await f.request(1, "/reports/summary?" + p);

    assert.equal(pg.activeHoldsMinor, "10000");
    assert.equal((await delayed).code, "ANALYTICS_UNAVAILABLE");
  } finally {
    ch.manage("unpause");
  }

  assert.equal((await f.request(1, path)).data.purchases.sumMinor, "11000000");
  console.log("AN-08: ClickHouse unavailable, HTTP 503, bid 201, PostgreSQL available");
}

async function revoke(f) {
  const { AnalyticsClient } = api("./dist/http/analytics/analytics.client.js");
  const client = f.app.get(AnalyticsClient);
  const original = client.read.bind(client);
  let hits = 0;

  client.read = async (...args) => {
    const response = await original(...args);

    hits++;
    // The public API never demotes owners. This change belongs to the isolated test fixture.
    await f.rows(
      `
        UPDATE memberships
        SET role = 'TRADER'
        WHERE org_id = $1
          AND role = 'OWNER'
      `,
      [f.accounts[1].orgId],
    );

    return response;
  };

  const path = "/analytics/summary?" + period(f.start, f.start + 180000);

  for (let i = 0; i < 2; i++) {
    const denied = await f.request(1, path, "GET", null, 403);

    assert.ok(!("data" in denied));
  }

  assert.equal(hits, 1);
  console.log("AN-05: role changed before delivery, 403 and no second service call");
}

async function main() {
  const ch = await clickhouse(process.env.TF_RUN);
  let server, f;

  try {
    ch.control("g0001", "migrate");
    const key = randomUUID() + randomUUID();

    server = await ch.serve("g0001", key);
    Object.assign(process.env, {
      ANALYTICS_ENABLED: "true",
      ANALYTICS_KEY: key,
      ANALYTICS_URL: server.address,
      ANALYTICS_GENERATION: "g0001",
    });
    process.env.ALLOWED_ORIGINS = `http://127.0.0.1:${randomInt(31000, 34000)}`;
    f = await round();
    const events = await controlledSale(f);

    await partial(f, ch, events);
    ch.control("g0001", "import", [], { events });
    await reports(f, events, server.address);
    await activity(f);
    await outage(f, ch);
    const { browser } = await import("../../e2e/analytics.mjs");

    await browser(f, () => revoke(f));
    for (const name of ["reports", "partial", "activity", "outage", "revoke"])
      console.log("TF-CHECK tests/integration/analytics/http.test.cjs#" + name);
  } finally {
    await f?.close();
    await server?.close();
    ch.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
