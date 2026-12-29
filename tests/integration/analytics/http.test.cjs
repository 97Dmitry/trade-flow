const { round } = require("../../support/platform-round.cjs");
const { clickhouse, binary } = require("../../support/clickhouse.cjs");
const { duplicateSale, sellerHistory } = require("../../support/analytics-sales.cjs");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { api } = require("../../support/apps.cjs");
const assert = require("node:assert/strict");
const { randomUUID, randomInt } = require("node:crypto");
const { createServer } = require("node:http");
const { once } = require("node:events");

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
  const summary = await f.request(1, "/analytics/summary?" + period(f.start, f.start + 180000));

  assert.equal(summary.data.winRatePercent, 100);
  assert.equal(summary.data.winRateStatus, "confirmed");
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
  const { AnalyticsClient } = api("./dist/http");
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

async function revisionBarrier(ch, org, deliver, test = "TestRevisionBarrier") {
  const child = spawn(binary("summary-test"), [`-test.run=^${test}$`], {
    env: { ...ch.credentials("g0001", "reader"), TF_RUN: process.env.TF_RUN, TF_SUMMARY_ORG: org },
    timeout: 30000,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const done = once(child, "exit");
  const lines = createInterface({ input: child.stdout });
  let delivered = false;

  try {
    for await (const line of lines) {
      if (line === "DELIVER") {
        assert(!delivered);
        deliver();
        delivered = true;
        child.stdin.end("DONE\n");
      } else if (line.includes("integrity_test.go:")) console.log(line);
    }

    assert.deepEqual(await done, [0, null]);
    assert(delivered);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}

async function scoped(f, signal, ch, duplicateLot, put, settled, outside) {
  const edge = Date.parse("2025-02-01T00:00:00.000Z");
  const shifted = (reverse, time) =>
    JSON.parse(JSON.stringify(duplicateLot(reverse)), (_, v) =>
      typeof v === "string" && /^\d{4}-.+Z$/.test(v) ? iso(Date.parse(v) - settled + time) : v,
    );
  const january = shifted(false, edge - 1);
  const february = shifted(true, edge);
  const missing = february.find((e) => e.data.ordinal === 2);
  const sale = february.find((e) => e.eventType === "DealSettled");
  const read = (who, from, to) => f.request(who, "/analytics/summary?" + period(from, to));
  const jan = () => read(1, edge - 1, edge);
  const both = () => read(1, edge - 1, edge + 1);

  assert.equal(missing.data.bidderOrgId, f.accounts[1].orgId);
  put(january);
  put(february.filter((e) => e !== missing && e !== sale));
  assert.equal((await jan()).data.winRatePercent, null);
  put([sale]);
  const begin = performance.now();
  const first = await jan();
  const cold = performance.now() - begin;
  const warm = performance.now();

  for (let i = 0; i < 10; i++) await jan();
  console.log("AN-03 scoped timing", { cold, warmMean: (performance.now() - warm) / 10 });
  assert.equal(first.meta.freshness, "incomplete");
  assert.equal(first.data.winRatePercent, 100);
  assert.equal(first.data.winRateStatus, "confirmed");
  assert.equal((await read(2, edge - 1, edge)).data.winRatePercent, 0);
  assert.equal((await read(0, edge - 1, edge + 1)).data.winRateStatus, "none");
  assert.throws(() => ch.control("g0001", "verify"));
  const partial = await both();

  assert.equal(partial.data.winRatePercent, null);
  assert.equal(partial.data.winRateStatus, "incomplete");
  await outside();
  await revisionBarrier(ch, f.accounts[1].orgId, () => put([sale]));

  for (const reason of ["RANGE_LOST", "QUARANTINE"]) {
    signal.gaps = [reason];
    assert.equal((await jan()).data.winRateStatus, "incomplete");
  }

  signal.gaps = [];
  put([missing, missing]);
  assert.equal((await both()).data.winRatePercent, 50);
  assert.equal((await read(1, edge, edge + 1)).data.winRatePercent, 0);
  assert.equal((await jan()).meta.freshness, "caught_up");
}

// Контролируем только сигнал доставки: запросы проходят через настоящие NestJS,
// Go и ClickHouse. До явного put недостающие сообщения доставиться не могут.
async function sellerContradiction(f, ch, signal, first, screen) {
  const { damaged, clean } = sellerHistory(f, first);
  const at = Date.parse("2025-01-16T00:00:00.000Z");
  const path = "/analytics/summary?" + period(at, at + 1);
  const read = () => f.request(1, path);
  const put = (events) => ch.control("g0001", "import", [], { events });

  put([...first, ...damaged]);
  const { data, meta } = await read();

  assert.equal(meta.generation, "g0001");
  assert.equal(meta.freshness, "incomplete");
  assert.deepEqual(meta.gaps, ["INCOMPLETE_HISTORY"]);
  assert.deepEqual(data.purchases, { count: 1, sumMinor: "11000000" });
  assert.deepEqual(data.sales, data.purchases);
  assert.deepEqual(
    [data.wonLots, data.participatedSoldLots, data.winRatePercent, data.winRateStatus],
    [1, 2, null, "incomplete"],
  );
  for (const who of [0, 2]) assert(!JSON.stringify(data).includes(f.accounts[who].orgId));
  await revisionBarrier(ch, f.accounts[1].orgId, () => put(first), "TestSellerRevision");
  await screen(false);

  ch.control("g0002", "migrate");
  ch.control("g0002", "import", [], { events: [...first, ...clean, ...first] });
  const old = process.env.ANALYTICS_URL;
  const next = await ch.serve("g0002", process.env.ANALYTICS_KEY, signal.gateway);

  try {
    process.env.ANALYTICS_GENERATION = signal.generation = "g0002";
    process.env.ANALYTICS_URL = next.address;
    const [fixed, other] = await Promise.all([read(), f.request(0, path)]);

    assert.equal(fixed.meta.generation, "g0002");
    assert.equal(fixed.meta.freshness, "caught_up");
    assert.deepEqual(fixed.data.purchases, data.purchases);
    assert.deepEqual(fixed.data.sales, data.sales);
    assert.deepEqual(
      [
        fixed.data.wonLots,
        fixed.data.participatedSoldLots,
        fixed.data.winRatePercent,
        fixed.data.winRateStatus,
      ],
      [1, 1, 100, "confirmed"],
    );
    assert.deepEqual([other.data.winRatePercent, other.data.winRateStatus], [0, "confirmed"]);
    await screen(true);
  } finally {
    process.env.ANALYTICS_GENERATION = signal.generation = "g0001";
    process.env.ANALYTICS_URL = old;
    await next.close();
  }

  assert.equal((await read()).data.winRateStatus, "incomplete");
  console.log("TF-CHECK tests/integration/analytics/http.test.cjs#sellerContradiction");
}

async function integrity(f, ch, events, signal, { convergence, rates, outside, seller }) {
  const settled = Date.parse(events.find((e) => e.eventType === "DealSettled").data.settledAt);
  const q = period(settled, settled + 1);
  const path = "/analytics/summary?" + q;
  const put = (part) => ch.control("g0001", "import", [], { events: part });
  const read = () => f.request(1, path);

  const check = async (rate, freshness) => {
    const { data, meta } = await read();

    assert.deepEqual(data.purchases, { count: 2, sumMinor: "22000000" });
    assert.equal(data.winRatePercent, rate);
    assert.equal(meta.freshness, freshness);

    return meta;
  };

  const duplicateLot = (reverse) => {
    const [a, b] = f.accounts.slice(1, 3).map((x) => x.orgId);

    return JSON.parse(JSON.stringify(duplicateSale(events)), (key, v) => {
      if (reverse && ["bidderOrgId", "buyerOrgId"].includes(key)) return v === a ? b : a;

      return v;
    });
  };

  signal.enabled = true;
  await scoped(f, signal, ch, duplicateLot, put, settled, outside);
  const second = duplicateLot(false);
  const deal = second.find((e) => e.eventType === "DealSettled");

  assert.equal((await f.request(0, path)).meta.freshness, "caught_up");
  assert.equal((await f.request(0, path)).data.winRatePercent, null);
  put([deal]);
  assert.ok((await check(null, "incomplete")).gaps.includes("INCOMPLETE_HISTORY"));
  await convergence(false);
  const delayed = second.filter((e) => e.eventType === "BidAccepted")[1];

  put(second.filter((e) => e !== delayed));
  await check(null, "incomplete");
  put([delayed]);
  await check(100, "caught_up");
  put([...events, ...second]);
  await check(100, "caught_up");
  await convergence(true);

  signal.generation = "g0002";
  await check(100, "unknown");
  signal.generation = "g0001";
  signal.lag = "3";
  await check(100, "lagging");
  signal.lag = "0";
  put(duplicateLot(true));

  for (const [who, won, participated, percent] of [
    [1, 2, 3, 66.67],
    [2, 1, 3, 33.33],
    [0, 0, 0, null],
  ]) {
    const { data, meta } = await f.request(who, path);

    assert.equal(meta.freshness, "caught_up");
    assert.deepEqual(
      [data.wonLots, data.participatedSoldLots, data.winRatePercent],
      [won, participated, percent],
    );
  }

  await rates();
  const first = JSON.parse(JSON.stringify(duplicateLot(false)), (_, v) =>
    typeof v === "string" && /^\d{4}-.+Z$/.test(v)
      ? iso(Date.parse(v) - settled + Date.parse("2025-01-16T00:00:00.000Z"))
      : v,
  );

  await sellerContradiction(f, ch, signal, first, seller);

  // Закрытие попадает в окно, а спорная дата расчёта уже за его пределами.
  const ambiguous = duplicateLot(true);
  const shifted = ambiguous.find((e) => e.eventType === "DealSettled");

  shifted.occurredAt = shifted.data.settledAt = iso(settled + 1);
  put(ambiguous);
  const uncertain = await read();

  assert.equal(uncertain.meta.freshness, "incomplete");
  assert.equal(uncertain.data.winRatePercent, null);
  assert.equal(uncertain.data.winRateStatus, "incomplete");

  const conflict = structuredClone(deal);

  conflict.eventId = randomUUID();
  conflict.data.amountMinor = "12000000";
  put([conflict]);

  for (const uri of [
    path,
    "/analytics/turnover?" + q + "&bucket=day&side=buy",
    "/analytics/activity?" + q,
    `/analytics/auctions/${f.auctionId}/price-history`,
  ]) {
    const { data, meta } = await f.request(1, uri);

    assert.equal(meta.freshness, "incomplete");
    assert.ok(meta.gaps.includes("PROJECTION_MISMATCH"));
    assert.equal(new Set(meta.gaps).size, meta.gaps.length);
    if (uri === path) assert.deepEqual(data.purchases, { count: 1, sumMinor: "11000000" });
  }

  signal.enabled = false;
  const { meta } = await read();

  assert.equal(meta.freshness, "incomplete");
  assert.ok(meta.gaps.includes("TELEMETRY_UNAVAILABLE"));
  assert.throws(() => ch.control("g0001", "verify"));
  // Две проигранные продажи и прежняя подтверждённая покупка в чистом поколении.
  ch.control("g0002", "migrate");
  ch.control("g0002", "import", [], {
    events: [...events, ...duplicateLot(true), ...duplicateLot(true)],
  });
  const third = ch.control("g0002", "summary", [
    f.accounts[1].orgId,
    iso(settled),
    iso(settled + 1),
  ]);

  assert.deepEqual(
    [third.wonLots, third.participatedSoldLots, third.winRatePercent],
    [1, 3, 33.33],
  );
  console.log("AN-03/04: partial 2 × 11000000, restored 100%, conflict excluded, clean 1/3");
}

async function main() {
  const ch = await clickhouse(process.env.TF_RUN);
  let server, f;
  const signal = { enabled: false, generation: "g0001", lag: "0" };
  const control = createServer((req, res) => {
    req.resume();
    if (!signal.enabled || req.url !== "/analytics/status") return res.writeHead(503).end();
    res.end(
      JSON.stringify({
        generation: signal.generation,
        measuredAt: iso(Date.now()),
        lastVerifiedAt: null,
        lagRecords: signal.lag,
        gaps: signal.gaps ?? [],
        freshness: signal.lag === "0" ? "caught_up" : "lagging",
      }),
    );
  });

  try {
    control.listen(0, "127.0.0.1");
    await once(control, "listening");
    ch.control("g0001", "migrate");
    const key = randomUUID() + randomUUID();

    signal.gateway = {
      PROJECTION_URL: `http://127.0.0.1:${control.address().port}`,
      PROJECTION_KEY: randomUUID() + randomUUID(),
    };
    server = await ch.serve("g0001", key, signal.gateway);
    Object.assign(process.env, {
      ANALYTICS_ENABLED: "true",
      // API, SSR и Chromium делят минутную квоту компании, включая отменённые при навигации запросы.
      ANALYTICS_LIMIT: "200",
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

    await browser(
      f,
      () => revoke(f),
      (screen) => integrity(f, ch, events, signal, screen),
    );
    for (const name of [
      "reports",
      "partial",
      "activity",
      "outage",
      "revoke",
      "integrity",
      "scoped",
    ])
      console.log("TF-CHECK tests/integration/analytics/http.test.cjs#" + name);
  } finally {
    control.close();
    await f?.close();
    await server?.close();
    ch.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
