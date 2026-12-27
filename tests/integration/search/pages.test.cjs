require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { rig } = require("./rig.cjs");
const { corpus } = require("./corpus.cjs");
const { until } = require("../../support/platform-round.cjs");
const { search } = require("../../support/apps.cjs");

const { currentAlias } = search("./dist/infrastructure/opensearch/aliases.js");

const ids = (page) => page.items.map((i) => i.id);
const page = (f, query, status = 200, account = 1) =>
  f.request(account, "/auctions?" + new URLSearchParams(query), "GET", undefined, status);
const bid = (f, id, amountMinor = "10500") =>
  f.request(1, `/auctions/${id}/bids`, "POST", { amountMinor }, 201);
const cancel = (f, id) =>
  f.request(0, `/auctions/${id}/cancel`, "POST", {
    expectedVersion: 2,
    reason: "Изменение комплектации",
  });
const publishLot = (f, id) =>
  f.request(0, `/auctions/${id}/publish`, "POST", { expectedVersion: 1 });

async function draftLot(f, title) {
  return (
    await f.request(
      0,
      "/auctions",
      "POST",
      {
        title,
        description: "Доставка оборудования со склада",
        categoryId: (await f.request(0, "/categories")).items[0].id,
        city: "Москва",
        unit: "шт",
        quantity: 1,
        durationSeconds: 120,
        startMinor: "10000",
        stepMinor: "500",
        startsAt: "now",
      },
      201,
    )
  ).id;
}

async function expire(admin) {
  const result = await admin.request("GET", "/_search/point_in_time/_all");
  const list = result.pits.map((p) => p.pit_id);

  assert(list.length > 0);
  await admin.request("DELETE", "/_search/point_in_time", { pit_id: list });
}

async function pages({ f, first, admin, publish, draft }) {
  const filters = { sort: "price_asc", phase: "LIVE", limit: 10 };
  const a = await page(f, filters);

  assert.equal(a.source, "opensearch", JSON.stringify(a.degradation));
  assert.deepEqual(
    ids(a),
    corpus.slice(0, 10).map((i) => i.id),
  );
  assert.ok(a.nextCursor);
  const more = { ...filters, cursor: a.nextCursor };

  for (const changed of [
    { sort: "price_desc" },
    { city: "Казань" },
    { limit: 9 },
    { cursor: a.nextCursor.slice(0, -3) + "xyz" },
  ]) {
    assert.equal((await page(f, { ...more, ...changed }, 409)).code, "SEARCH_RESTART_REQUIRED");
  }

  assert.equal((await page(f, more, 409, 2)).code, "SEARCH_RESTART_REQUIRED");
  f.clock(f.start + 4000);
  await Promise.all([cancel(f, corpus[10].id), bid(f, corpus[11].id), publishLot(f, draft.id)]);
  await publish();
  await first.fence();
  await first.verify();
  f.clock(f.start + 3600000);
  const b = await page(f, more);

  assert.equal(b.items[0].amountMinor, "10500");
  assert.deepEqual(ids(await page(f, more)), ids(b));
  const c = await page(f, { ...filters, cursor: b.nextCursor });

  assert.deepEqual(
    [...ids(a), ...ids(b), ...ids(c)],
    corpus
      .slice(0, 31)
      .filter((_, i) => i !== 10)
      .map((i) => i.id),
  );
  f.clock(f.start + 5000);
  assert.deepEqual(ids(await page(f, { q: "ZX-909" })), [draft.id]);
  await expire(admin);
  assert.equal((await page(f, more, 409)).code, "SEARCH_CURSOR_EXPIRED");
  console.log("SE-06: три страницы, повтор и потеря PIT");
  console.log("TF-CHECK tests/integration/search/pages.test.cjs#pages");
}

async function generations({ f, first, admin, publish, build, status }) {
  const lot = await draftLot(f, "Сервер G811");
  const before = await page(f, { sort: "price_asc", limit: 5 });
  const replacement = await build("g0003", async () => {
    await Promise.all([publishLot(f, lot), bid(f, corpus[40].id), cancel(f, corpus[41].id)]);
    await publish();
    await first.fence();
  });

  replacement.proc = replacement.start();
  await replacement.fence();

  const switchTo = async (from, to, fail = false) => {
    assert.deepEqual(await from.proc.stop(), [0, null]);

    try {
      await to.fence();
      if (fail) await to.verify(true, (events) => events.slice(1));
      else await to.verify(true);
    } finally {
      from.proc = from.start();
      await from.proc.waitStarted();
    }
  };

  await assert.rejects(switchTo(first, replacement, true), /DOCUMENT_MISMATCH/);
  assert.equal(await currentAlias(admin), first.index);
  await switchTo(first, replacement);
  assert.equal(await currentAlias(admin), replacement.index);
  assert.equal((await status.post("status", {})).generation, "g0003");
  const continued = await page(f, { sort: "price_asc", limit: 5, cursor: before.nextCursor });

  assert.deepEqual(
    ids(continued),
    corpus.slice(5, 10).map((i) => i.id),
  );
  const extra = await draftLot(f, "Контроллер D189");

  await Promise.all([publishLot(f, extra), bid(f, corpus[42].id), cancel(f, lot)]);
  await publish();
  await Promise.all([first.fence(), replacement.fence()]);
  await switchTo(replacement, first);
  assert.equal(await currentAlias(admin), first.index);
  assert.equal((await status.post("status", {})).generation, "g0002");

  for (const gen of [first, replacement]) {
    const checked = await gen.verify();

    assert.equal(checked.documents - checked.visible, 3);
    assert.equal((await gen.read(lot)).visible, false);
    assert.equal((await gen.read(extra)).visible, true);
    assert.equal((await gen.read(corpus[42].id)).currentMinor, 10500);
    assert((await gen.lag()).every((p) => p.committed === p.offset));
  }

  console.log("SE-08: переключение и откат после одновременных изменений");
  console.log("TF-CHECK tests/integration/search/pages.test.cjs#generations");
}

async function outage({ f, os, first, publish, admin, reader }) {
  const filters = { q: "сервер", sort: "relevance", limit: 6 };

  f.clock(f.start - 240000);
  const due = await draftLot(f, "Станок Z187");

  await publishLot(f, due);
  // Событие датировано прошлым. Пока оно в очереди, проверка свежести
  // может переключить каталог на FTS ещё до обращения к OpenSearch.
  await publish();
  await first.fence();
  const before = await page(f, filters);

  assert.equal(before.source, "opensearch");
  assert.ok(before.nextCursor);
  os.manage("pause");
  let fallback;

  try {
    const now = Date.now();

    fallback = await page(f, filters);
    assert.equal(fallback.source, "postgres");
    assert.equal(fallback.degradation, "SEARCH_UNAVAILABLE");
    assert(Date.now() - now < 3500);
    assert.equal(
      (await page(f, { ...filters, cursor: before.nextCursor }, 409)).code,
      "SEARCH_RESTART_REQUIRED",
    );
    await bid(f, due);
    f.clock(f.start);
    assert.equal((await f.closeNext()).outcome, "SOLD");
    await f.request(1, "/auctions", "GET", undefined, 404, {
      "x-organization-id": f.accounts[0].orgId,
    });
    await page(f, { limit: 101 }, 400);
  } finally {
    os.manage("unpause");
    f.clock(f.start + 6000);
  }

  await publish();
  await first.fence();
  await first.verify();
  assert.equal((await first.read(due)).visible, false);
  const more = await page(f, { ...filters, cursor: fallback.nextCursor });

  assert.equal(more.source, "postgres");
  assert.equal(new Set([...ids(fallback), ...ids(more)]).size, 12);
  await until(async () => {
    assert.equal(reader.exitCode, null);
    assert.equal(reader.signalCode, null);

    return (await page(f, { q: "R-740" })).source === "opensearch";
  }, "search recovered");
  const saved = process.env.SEARCH_API_KEY;

  try {
    process.env.SEARCH_API_KEY = "0".repeat(48);
    await page(f, { q: "R-740" }, 403);
  } finally {
    process.env.SEARCH_API_KEY = saved;
  }

  const { catalogBrowser, continuationBrowser } = await import("../../e2e/search.mjs");

  await catalogBrowser(f, (args) => continuationBrowser(args, () => expire(admin), os));
  console.log("SE-07: FTS, ставка и расчёт в паузе OpenSearch");
  console.log("TF-CHECK tests/integration/search/pages.test.cjs#outage");
}

rig(async (env) => {
  process.env.CATALOG_ENGINE = "opensearch";
  env.first.proc = env.first.start();
  await pages(env);
  await generations(env);
  await outage(env);
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
