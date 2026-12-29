require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { rig } = require("./rig.cjs");
const { Worker } = require("node:worker_threads");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { replacement: replaceProjection, missingSource } = require("../../support/replacement.cjs");
const { corpus } = require("./corpus.cjs");
const { until } = require("../../support/platform-round.cjs");
const { whenPending, beforeActivation } = require("../../support/pending-delivery.cjs");
const { setTimeout: delay } = require("node:timers/promises");
const { search, web } = require("../../support/apps.cjs");

const { bootstrap, currentAlias, switchAlias } = search("./dist/infrastructure/opensearch/cli");
const { alias } = search("./dist/domain");
const { SearchNode, BulkWriter } = search("./dist/infrastructure/opensearch/writer");
const { documentOf } = search("./dist/application");
const { legacyProgress } = require("../../support/legacy-progress.cjs");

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

async function snapshotBudget({ f, admin, logs }) {
  const { QueryClient } = web("@tanstack/react-query");
  const { webImports } = await import("../../../apps/web/test/web-imports.mjs");
  const hooks = webImports({
    "./catalog-params": "../src/views/marketplace/model/catalog-params.ts",
  });
  const { catalogQueries } =
    await import("../../../apps/web/src/views/marketplace/model/catalog-queries.ts");

  hooks.deregister();
  const count = async () => (await admin.request("GET", "/_search/point_in_time/_all")).pits.length;
  const attempts = () => logs.join("").match(/TF-PIT-OPEN/g)?.length ?? 0;
  const query = { phase: "LIVE", sort: "price_asc" };
  const counts = [];
  let batches = 0;
  const tabs = Array.from({ length: 32 }, () => {
    const api = async (_method, path, { query }) => {
      assert.equal(path, "/auctions");
      if (query.visibleIds) batches++;

      return page(f, Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined)));
    };

    const client = new QueryClient();
    const request = catalogQueries(
      api,
      new URLSearchParams(query).toString(),
      "buyer",
      f.accounts[1].orgId,
    ).lots;

    return () => client.fetchQuery(request);
  });

  const wave = async () => {
    const result = [];
    for (let i = 0; i < tabs.length; i += 4)
      result.push(...(await Promise.all(tabs.slice(i, i + 4).map((read) => read()))));

    return result;
  };

  assert.equal(await count(), 0);
  const start = Date.now();
  const original = await wave();

  for (const p of original) {
    assert.equal(p.source, "opensearch");
    assert.equal(p.items.length, 25);
    assert(p.nextCursor);
  }

  counts.push(attempts());

  for (const second of [15, 30, 45]) {
    await delay(Math.max(0, start + second * 1000 - Date.now()));
    if (second === 45) f.clock(f.start + 3600000);

    const update = await wave();

    update.forEach((p, i) => {
      assert.equal(p.nextCursor, original[i].nextCursor);
      assert.equal(p.source, "opensearch");
      assert.deepEqual(ids(p), second === 45 ? [] : ids(original[i]));
    });
    assert.equal(await count(), 32);
    counts.push(attempts());
  }

  assert.equal(batches, 96);
  assert.deepEqual(counts, [32, 32, 32, 32]);
  f.clock(f.start);
  const more = { ...query, cursor: original[0].nextCursor };
  const second = await page(f, more);

  assert.equal(second.source, "opensearch");
  assert.equal(new Set([...ids(original[0]), ...ids(second)]).size, 50);
  assert.deepEqual(ids(await page(f, more)), ids(second));
  assert.equal((await page(f, more, 409, 2)).code, "SEARCH_RESTART_REQUIRED");
  const [id] = ids(original[0]);
  for (const bad of [
    { visibleIds: id, cursor: more.cursor },
    { visibleIds: `${id},${id}` },
    { visibleIds: "bad" },
    {
      visibleIds: corpus
        .slice(0, 26)
        .map((d) => d.id)
        .join(","),
    },
  ])
    await page(f, bad, 400);

  await until(async () => (await count()) === 0, "PIT TTL", 30000);
  assert.equal((await page(f, more, 409)).code, "SEARCH_CURSOR_EXPIRED");

  for (let i = 0; i < 32; i++) {
    const group = await Promise.all(Array.from({ length: 4 }, () => page(f, { limit: 1 })));
    for (const result of group) assert(result.source === "opensearch" && result.nextCursor);
  }

  assert.equal(await count(), 128);
  const degraded = await page(f, { limit: 1 });

  assert.equal(degraded.source, "postgres");
  assert.equal(degraded.degradation, "SEARCH_UNAVAILABLE");
  assert.equal(attempts(), 160);
  assert(logs.join("").includes("PIT_LIMIT"));
  await until(async () => (await count()) === 0, "128 PIT TTL", 75000);
  console.log(
    "SE-06 PIT",
    JSON.stringify({ counts, batches, capacity: 128, after: await count() }),
  );
  console.log("TF-CHECK tests/integration/search/pages.test.cjs#snapshotBudget");
}

async function pages({ f, first, admin, publish, draft, rotate, logs }) {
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
  await rotate();
  const second = await page(f, more);

  assert.deepEqual(ids(await page(f, more)), ids(second));
  assert.deepEqual(
    [...ids(a), ...ids(second)],
    corpus.slice(0, 20).map((item) => item.id),
  );
  assert.equal(logs.join("").match(/TF-PIT-OPEN/g)?.length, 1);
  assert.equal((await page(f, more, 409, 2)).code, "SEARCH_RESTART_REQUIRED");
  f.clock(f.start + 4000);
  await Promise.all([cancel(f, corpus[10].id), bid(f, corpus[11].id), publishLot(f, draft.id)]);
  await publish();
  await first.fence();
  await first.verify();
  const checked = await page(f, {
    visibleIds: [corpus[11].id, corpus[10].id, corpus[12].id].join(","),
  });

  assert.deepEqual(ids(checked), [corpus[11].id, corpus[12].id]);
  assert.equal(checked.items[0].amountMinor, "10500");
  assert.equal(checked.nextCursor, null);
  assert.deepEqual(ids(await page(f, { visibleIds: corpus[11].id, maxPriceMinor: "10000" })), []);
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

async function recoverSwitch({ f, admin, os, operator, status, first }, replacement) {
  const { SEARCH_CA, SEARCH_NODE, SEARCH_PASSWORD } = os.env("admin");
  const { db, auth } = operator;
  let saved = {
    known: ["g0002", "g0003"],
    active: "g0002",
    previous: "g0003",
    sources: {
      g0002: { archive: "old", hash: "checked" },
      g0003: { archive: "new", hash: "checked" },
    },
  };
  const operations = [];

  const env = {
    OPERATOR_DATABASE_URL: db,
    KAFKA_USERNAME: auth.username,
    KAFKA_BROKERS: auth.bootstrapBrokers.join(","),
    KAFKA_PASSWORD: auth.password,
    SEARCH_CA,
    SEARCH_NODE,
    SEARCH_PASSWORD,
  };

  const attempt = async (to, fault) => {
    const worker = new Worker(require.resolve("./switch-command.mjs"), {
      workerData: { saved, to, fault, env },
    });
    let result;

    worker.once("message", (value) => {
      result = value;
    });
    const [code] = await once(worker, "exit");

    assert.equal(code, 0);
    assert(result?.operation);
    operations.push(result.operation);
    saved = result.saved;
    if (result.failure) throw Error(result.failure);
  };

  for (const [fault, target] of [
    ["post", "g0003"],
    ["read", "g0002"],
    ["commit", "g0003"],
    ["file", "g0002"],
  ]) {
    const from = saved.active;

    await Promise.all([first.fence(), replacement.fence()]);
    assert.equal((await page(f, { q: "ничегонет" })).source, "opensearch");
    await assert.rejects(
      attempt(target, fault),
      /SEARCH_MISMATCH|CONFIRMATION_LOST|ACK_LOST|SAVE_INTERRUPTED/,
    );
    assert.equal(saved.active, from);
    assert.equal(await currentAlias(admin), target === "g0003" ? replacement.index : first.index);

    if (fault === "post" || fault === "read") {
      assert.equal((await page(f, { q: "ничегонет" })).source, "postgres");
      await assert.rejects(status.post("status", {}), /Projection control unavailable/);
      const id = saved.pending.id;

      saved.pending.id = randomUUID();
      await assert.rejects(attempt(target), /SWITCH_BUSY/);
      saved.pending.id = id;
    }

    if (fault === "post") {
      // Тестовая поломка второй привязкой. Оператор не вправе выбирать
      // «правильную» из двух, даже зная ID незавершённой операции.
      const binding = { alias, index: first.index };

      await admin.request("POST", "/_aliases", { actions: [{ add: binding }] });

      try {
        await assert.rejects(attempt(target), /AMBIGUOUS_ALIAS/);
        await assert.rejects(currentAlias(admin), /AMBIGUOUS_ALIAS/);
        assert.equal((await page(f, { q: "ничегонет" })).source, "postgres");
      } finally {
        await admin.request("POST", "/_aliases", { actions: [{ remove: binding }] });
      }

      const foreign = await bootstrap(admin, os.env("admin", "g0010"));

      await switchAlias(admin, "g0010", replacement.index);

      try {
        await assert.rejects(attempt(target), /FOREIGN_ALIAS/);
        assert.equal(await currentAlias(admin), foreign);
      } finally {
        await switchAlias(admin, "g0003", foreign);
      }
    }

    if (fault === "commit") {
      assert.equal((await status.post("status", {})).generation, target);
      await switchAlias(admin, from, replacement.index);
      assert.equal((await page(f, { q: "ничегонет" })).source, "postgres");
    }

    const id = saved.pending.id;

    await attempt(target);
    assert.equal(operations.at(-1), id);
    assert.equal(saved.active, target);
    assert.equal(saved.previous, from);
    assert.equal((await status.post("status", {})).generation, target);
    assert.equal(await currentAlias(admin), target === "g0003" ? replacement.index : first.index);
    assert(first.proc.exitCode === null && replacement.proc.exitCode === null);
  }

  saved.pending = { id: operations[0], from: "g0002", to: "g0003" };
  await assert.rejects(attempt("g0003"), /STALE_SWITCH/);
  assert.equal(await currentAlias(admin), first.index);
  assert.equal((await status.post("status", {})).generation, "g0002");
  console.log("TF-CHECK tests/integration/search/pages.test.cjs#recoverSwitch");
}

async function liveSwitch({ f, first, publish, admin }, replacement) {
  const hot = await draftLot(f, "Станок Q-547");

  await publishLot(f, hot);
  await assert.rejects(replacement.verify(true), /QUEUE_NOT_EMPTY/);
  const events = new Set();

  for (const [i, to] of [replacement, first].entries()) {
    const start = Date.now();
    // Одна обязательная запись ждёт relay в момент открытия снимка.
    const queued = await draftLot(f, "Принтер S-697");

    await publishLot(f, queued);
    const [pending] = await f.rows(
      `
      SELECT event_id AS id
      FROM integration_events
      WHERE aggregate_id = $1 AND stream = 'search-documents'
    `,
      [queued],
    );
    const result = await whenPending(pending.id, publish, () =>
      to.verify(
        true,
        async (expected) => {
          assert(expected.some((e) => e.auctionId === queued));
          await cancel(f, queued);
          await f.request(
            i + 1,
            `/auctions/${hot}/bids`,
            "POST",
            { amountMinor: String(10500 + i * 500) },
            201,
          );
          f.clock(f.start - 240000);
          const other = await draftLot(f, "Генератор J-723");

          await publishLot(f, other);
          await bid(f, other);
          f.clock(f.start - 119000);
          const closed = await f.closeNext();

          assert.deepEqual([closed.auctionId, closed.outcome], [other, "SOLD"]);
          f.clock(f.start + 5000);
          const ids = await f.rows(
            `
        SELECT event_id AS id
        FROM integration_events
        WHERE stream = 'search-documents'
          AND aggregate_id = ANY ($1)
      `,
            [[hot, queued, other]],
          );
          const fresh = ids.filter(
            (e) => !events.has(e.id) && !expected.some((v) => v.eventId === e.id),
          );

          assert.ok(fresh.length >= 5);
          fresh.forEach((e) => events.add(e.id));
          await publish();
          await Promise.all([first.fence(), replacement.fence()]);

          return expected;
        },
        true,
      ),
    );

    assert(result.advanced >= 3);
    assert.equal(await currentAlias(admin), to.index);
    assert.equal((await to.read(queued)).visible, false);
    assert.equal((await to.read(hot)).currentMinor, 10500 + i * 500);
    assert.ok(Date.now() - start < 90000);
  }

  await publish();

  for (const gen of [first, replacement]) {
    await gen.fence();
    await gen.verify();
  }

  console.log("SE-08 live: %d фактов во время переключения и возврата", events.size);
  console.log("TF-CHECK tests/integration/search/pages.test.cjs#liveSwitch");
}

async function generations(env) {
  const { f, first, admin, publish, build, status } = env;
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
    assert.equal(from.proc.exitCode, null);
    await to.fence();
    if (fail) await to.verify(true, (events) => events.slice(1));
    else await to.verify(true);
  };

  await assert.rejects(switchTo(first, replacement, true), /DOCUMENT_MISMATCH/);
  assert.equal(await currentAlias(admin), first.index);
  await switchTo(first, replacement);
  assert.equal(await currentAlias(admin), replacement.index);
  assert.equal((await status.post("status", {})).generation, "g0003");
  await env.rotate();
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

  await recoverSwitch(env, replacement);

  for (const gen of [first, replacement]) {
    const checked = await gen.verify();

    assert.equal(checked.documents - checked.visible, 3);
    assert.equal((await gen.read(lot)).visible, false);
    assert.equal((await gen.read(extra)).visible, true);
    assert.equal((await gen.read(corpus[42].id)).currentMinor, 10500);
    assert((await gen.lag()).every((p) => p.committed === p.offset));
  }

  await liveSwitch(env, replacement);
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

// Последняя проверка одноразового брокера: за границей архива истёк
// диапазон, уже обработанный рабочей группой, но не кандидатом.
async function lostSwitchRange({
  f,
  first,
  build,
  publish,
  expireRange,
  status,
  admin,
  operator,
  os,
}) {
  const candidate = await build("g0004");
  const id = await draftLot(f, "Принтер T-952");

  await publishLot(f, id);
  await publish();
  await first.fence();
  await first.verify(true, (v) => v, true);
  const before = await candidate.lag();
  const missed = before.filter((p) => p.committed !== p.offset);

  assert.equal(missed.length, 1);
  await expireRange(missed[0]);
  await assert.rejects(
    candidate.verify(true, (v) => v, true),
    /RANGE_LOST/,
  );
  const p = missed[0];
  const cli = spawnSync(
    process.execPath,
    [
      "apps/cli/dist/main.js",
      "events:check-search",
      "--generation",
      "g0004",
      "--live",
      "--activate",
      "--from",
      "g0002",
      "--operation",
      randomUUID(),
    ],
    {
      encoding: "utf8",
      timeout: 30000,
      env: {
        ...os.env("admin"),
        KAFKA_BROKERS: operator.auth.bootstrapBrokers.join(","),
        KAFKA_USERNAME: "search",
        KAFKA_PASSWORD: operator.auth.password,
        OPERATOR_DATABASE_URL: operator.db,
      },
    },
  );

  assert.equal(cli.status, 1);
  assert.equal(cli.stdout, "");
  assert.equal(
    cli.stderr.trim(),
    `Command failed: RANGE_LOST ${p.topic}:${p.partition} next=${p.committed} range=[${p.offset},${p.offset}]`,
  );
  const after = await candidate.lag();

  assert.deepEqual(
    after.map((p) => p.committed),
    before.map((p) => p.committed),
  );
  assert.equal(await currentAlias(admin), first.index);
  assert.equal((await status.post("status", {})).generation, "g0002");
  const result = await page(f, { q: "T-952" });

  assert.equal(result.source, "opensearch");
  assert(ids(result).includes(id));
  await first.fence();
  assert.equal(await first.repeat(), first.group);
  const fresh = await build("g0005");

  await fresh.fence();
  await fresh.verify(true, (v) => v, true);
  assert.equal(await currentAlias(admin), fresh.index);
  assert.equal((await status.post("status", {})).generation, "g0005");
  await first.verify(true, (v) => v, true);
  assert.equal(await currentAlias(admin), first.index);
  assert.equal((await status.post("status", {})).generation, "g0002");
  assert(ids(await page(f, { q: "T-952" })).includes(id));
  console.log("TF-CHECK tests/integration/search/pages.test.cjs#lostSwitchRange");
}

// Каждый вызов заново читает файл оператора. В тесте подменён только
// транспорт Compose, CLI сверяет документы и переносит настоящий alias.
function replacementCommand({ dir, operator, os }, source, run, plan, previous = null) {
  const file = join(dir, `${plan.id}.json`);
  const moves = join(dir, `${plan.id}.moves`);
  const saved = () => JSON.parse(readFileSync(file, "utf8"));

  writeFileSync(
    file,
    JSON.stringify({
      known: [source.gen, previous, run.gen].filter(Boolean),
      active: source.gen,
      previous,
    }),
    { mode: 0o600 },
  );

  const attempt = async (action, hash = plan.hash, fault, id = plan.id, to = run.gen) => {
    const worker = new Worker(require.resolve("./switch-command.mjs"), {
      stdout: true,
      workerData: {
        file,
        to,
        fault,
        args: [
          "--generation",
          to,
          "--" + action,
          "--operation",
          id,
          ...(action === "preview" ? [] : ["--plan", hash]),
        ],
        env: {
          ...os.env("admin"),
          OPERATOR_DATABASE_URL: operator.db,
          KAFKA_USERNAME: "search",
          KAFKA_BROKERS: operator.auth.bootstrapBrokers.join(","),
          KAFKA_PASSWORD: operator.auth.password,
          COUNT_MOVES: moves,
        },
      },
    });

    worker.stdout.resume();
    const [result] = await once(worker, "message");

    assert.deepEqual(result.saved, saved());
    if (result.failure) throw Error(result.failure);

    return result.reply;
  };

  return { saved, moves, attempt };
}

async function reviseAfterMove(env, run, plan, addIncident, incidents) {
  const { f, first, admin, status } = env;
  const { saved, moves, attempt } = replacementCommand(env, first, run, plan, "g0006");

  const verify = async (n, committed = false) => {
    assert.equal(await currentAlias(admin), run.index);
    assert.equal(readFileSync(moves, "utf8"), "move\n");
    const active = await f.rows(
      "SELECT group_name FROM projection_runs WHERE consumer = 'search' AND state = 'active'",
    );

    assert.deepEqual(active, [{ group_name: committed ? run.group : first.group }]);
    const rows = await incidents();

    assert.equal(rows.length, n);
    assert(rows.every((r) => r.replaced_by === (committed ? plan.id : null)));
    const switches = await f.rows("SELECT phase FROM search_switches WHERE operation_id = $1", [
      plan.id,
    ]);

    assert.deepEqual(switches, [{ phase: committed ? "committed" : "moving" }]);

    if (committed) assert.equal((await status.post("status", {})).generation, run.gen);
    else {
      await assert.rejects(status.post("status", {}), /Projection control unavailable/);
      assert.equal((await page(f, { q: "ничегонет" })).source, "postgres");
    }
  };

  await assert.rejects(attempt("apply", plan.hash, "post"), /SEARCH_MISMATCH/);
  const old = saved();

  assert.deepEqual(old.pending, { id: plan.id, from: first.gen, to: run.gen, hash: plan.hash });
  await verify(1);
  await addIncident();
  await assert.rejects(attempt("apply"), /PLAN_CHANGED/);
  await assert.rejects(attempt("abandon"), /EFFECT_POSSIBLE/);
  await assert.rejects(attempt("preview"), /намерение/);
  assert.deepEqual(saved(), old);
  await verify(2);
  await assert.rejects(attempt("revise", plan.hash, "revision"), /REVISION_LOST/);
  assert.deepEqual(saved(), old);
  await verify(2);
  await assert.rejects(attempt("revise", plan.hash, undefined, randomUUID()), /намерение/);
  await assert.rejects(attempt("revise", plan.hash, undefined, plan.id, "g0006"), /намерение/);
  const revised = await attempt("revise");

  assert.equal(revised.revision, 2);
  assert.equal(revised.previousHash, plan.hash);
  assert.equal(revised.id, plan.id);
  assert.equal(revised.alias, run.index);
  assert.equal(revised.next, "apply");
  assert.notEqual(revised.hash, plan.hash);
  assert.equal(revised.boundary.length, plan.boundary.length);
  assert.deepEqual(
    revised.added,
    revised.cases.filter((c) => c.id !== plan.cases[0].id).map((c) => c.id),
  );
  assert.deepEqual(revised.changed, []);
  assert.equal(saved().pending.hash, revised.hash);
  assert.equal(saved().pending.revision, 2);
  assert.equal(saved().active, first.gen);
  await verify(2);

  const approve = (hash) => ({ id: plan.id, hash, action: "apply" });

  await assert.rejects(run.verify(true, undefined, true, approve(plan.hash)), /PLAN_CHANGED/);
  await assert.rejects(attempt("apply"), /намерение/);
  await assert.rejects(attempt("abandon", revised.hash), /EFFECT_POSSIBLE/);
  await assert.rejects(
    run.verify(
      true,
      async (events) => {
        await assert.rejects(
          run.verify(true, undefined, true, approve(plan.hash)),
          /VERIFICATION_BUSY/,
        );

        return events.slice(1);
      },
      true,
      approve(revised.hash),
    ),
    /DOCUMENT_MISMATCH/,
  );
  await verify(2);
  await assert.rejects(attempt("apply", revised.hash, "commit"), /ACK_LOST/);
  assert.equal(saved().active, first.gen);
  assert.equal(saved().pending.hash, revised.hash);
  await verify(2, true);
  assert.equal((await attempt("apply", revised.hash)).phase, "committed");
  assert.equal(saved().active, run.gen);
  assert.equal(saved().previous, null);
  assert.equal(saved().pending, undefined);
  await verify(2, true);
  const audit = await f.rows(
    `SELECT r.plan_hash, p.previous_hash, p.plan_hash AS revised, r.committed_hash
     FROM projection_replacements r JOIN projection_revisions p USING (operation_id)
     WHERE r.operation_id = $1`,
    [plan.id],
  );

  assert.deepEqual(audit, [
    {
      plan_hash: plan.hash,
      previous_hash: plan.hash,
      revised: revised.hash,
      committed_hash: revised.hash,
    },
  ]);
  console.log("TF-CHECK tests/integration/search/pages.test.cjs#reviseAfterMove");

  return revised;
}

async function replaceDamaged(env) {
  const { f, first, build, admin, status, publish, expireRange } = env;
  const intent = { id: randomUUID(), from: first.gen };
  const current = await replaceProjection({
    f,
    consumer: "search",
    source: first,
    build: async (gen) => {
      const run = await build(gen);

      await run.fence();

      if (gen === "g0006") {
        const execute = (withdraw) =>
          run.verify(true, undefined, false, undefined, false, { ...intent, withdraw });

        await assert.rejects(execute(false), /OPEN_QUARANTINE/);
        assert.equal((await execute(true)).phase, "abandoned");
        assert.equal((await execute(true)).phase, "abandoned");
        await assert.rejects(execute(false), /STALE_SWITCH/);
        assert.equal(await currentAlias(admin), first.index);
      }

      return run;
    },
    apply: (run, plan) => run.verify(true, undefined, true, plan),
    inspect: async (run) => assert.equal(await currentAlias(admin), run.index),
    afterEffect: (...args) => reviseAfterMove(env, ...args),
  });

  // Позиция уже активной группы недоступна. Потребитель A не перезапускается.
  await env.rotate();
  const filters = { phase: "LIVE", sort: "price_asc", limit: 5 };
  const before = await page(f, filters);

  assert.equal(before.source, "opensearch");
  assert.ok(before.nextCursor);
  const id = await draftLot(f, "Принтер T-953");

  await publishLot(f, id);
  await publish();
  const missed = (await current.lag()).filter((p) => p.committed !== p.offset);

  assert.equal(missed.length, 1);
  await expireRange(missed[0]);
  const next = await build("g0008");

  await next.fence();
  await assert.rejects(next.verify(true, undefined, true), /RANGE_LOST/);
  const preview = await next.verify(true, undefined, true, { action: "preview", id: randomUUID() });

  assert.equal(preview.lost.length, 1);
  await next.verify(true, undefined, true, { action: "apply", id: preview.id, hash: preview.hash });
  assert.equal(await currentAlias(admin), next.index);
  assert.equal((await status.post("status", {})).generation, next.gen);
  await env.rotate();
  assert.equal(
    (await page(f, { ...filters, cursor: before.nextCursor }, 409)).code,
    "SEARCH_RESTART_REQUIRED",
  );
  assert.equal(
    (await current.lag()).find((p) => p.partition === missed[0].partition).committed,
    missed[0].committed,
  );
  await assert.rejects(current.verify(true, undefined, true), /PROJECTION_NOT_READY/);
  const reserve = await build("g0009");

  await missingSource(f, next, "search-documents", () =>
    reserve.verify(true, undefined, true, { action: "preview", id: randomUUID() }),
  );
  assert.equal(await currentAlias(admin), next.index);
  console.log("TF-CHECK tests/integration/search/pages.test.cjs#replaceDamaged");
}

async function upgradeSearch({ f, k, admin, os, clean }) {
  let writer, index;
  const legacy = await legacyProgress(f, k, "search", async (gen, event) => {
    if (!writer) {
      index = await bootstrap(admin, os.env("admin", gen));
      const node = new SearchNode(os.env("writer", gen));

      clean(() => node.close());
      writer = new BulkWriter(node, gen);
    }

    await writer.write([documentOf(event)]);
  });

  await switchAlias(admin, legacy.gen, null);
  assert.equal(await currentAlias(admin), index);

  return async ({ first, status, control, dir, operator }) => {
    const run = (target, request) => {
      assert.equal(target, first.gen);
      const intent = request && { id: request.id, from: legacy.gen };

      return first.verify(true, undefined, true, request, false, intent);
    };

    const plan = await legacy.plan(first.gen, run, () => currentAlias(admin));
    const { saved, moves, attempt } = replacementCommand(
      { dir, operator, os },
      legacy,
      first,
      plan,
    );

    await assert.rejects(attempt("apply", plan.hash, "post"), /SEARCH_MISMATCH/);
    assert.equal(await currentAlias(admin), first.index);
    await assert.rejects(status.post("status", {}), /Projection control unavailable/);
    const { point, event } = legacy;

    const conflict = (offset) =>
      control(legacy.group).post("store", {
        reason: "CONFLICT",
        topic: point.topic,
        partition: point.partition,
        offset,
        key: Buffer.from(event.auctionId).toString("base64"),
        value: Buffer.from(JSON.stringify(event)).toString("base64"),
        headers: [],
      });

    await conflict("99");
    await assert.rejects(attempt("apply"), /PLAN_CHANGED/);
    assert.equal(saved().pending.hash, plan.hash);
    const revised = await attempt("revise");

    assert.deepEqual(revised.progress, plan.progress);
    assert.equal(revised.cases.length, 1);
    assert.equal(revised.cases[0].reason, "CONFLICT");
    assert.equal(revised.revision, 2);
    assert.equal(saved().pending.hash, revised.hash);
    await beforeActivation(
      () => conflict("98"),
      () =>
        assert.rejects(
          run(first.gen, { action: "apply", id: plan.id, hash: revised.hash }),
          /PLAN_CHANGED/,
        ),
    );
    const links = () =>
      f.rows("SELECT replaced_by FROM quarantine_cases WHERE group_name = $1", [legacy.group]);

    assert.deepEqual(await links(), [{ replaced_by: null }, { replaced_by: null }]);
    assert.equal(saved().pending.hash, revised.hash);
    assert.equal(await currentAlias(admin), first.index);
    await assert.rejects(status.post("status", {}), /Projection control unavailable/);
    const final = await attempt("revise", revised.hash);

    assert.equal(final.previousHash, revised.hash);
    assert.equal(final.revision, 3);
    assert.equal(final.cases.length, 2);
    assert.equal(final.added.length, 1);
    assert.deepEqual(final.progress, plan.progress);
    await assert.rejects(attempt("apply", revised.hash), /отпечаток плана/);
    await assert.rejects(
      run(first.gen, { action: "apply", id: plan.id, hash: revised.hash }),
      /PLAN_CHANGED/,
    );
    await assert.rejects(attempt("apply", final.hash, "commit"), /ACK_LOST/);
    assert.equal(saved().active, legacy.gen);
    assert.deepEqual(await links(), [{ replaced_by: plan.id }, { replaced_by: plan.id }]);
    assert.equal((await attempt("apply", final.hash)).phase, "committed");
    assert.equal(saved().active, first.gen);
    assert.equal(saved().pending, undefined);
    assert.equal(readFileSync(moves, "utf8"), "move\n");
    await legacy.check(final);
    assert.equal(await currentAlias(admin), first.index);
    assert.equal((await status.post("status", {})).generation, first.gen);
    console.log("TF-CHECK tests/integration/search/pages.test.cjs#upgradeSearch");
  };
}

rig(
  async function pagination(env) {
    process.env.CATALOG_ENGINE = "opensearch";
    env.first.proc = env.first.start();
    if (process.argv[2] === "--pit") return snapshotBudget(env);
    await pages(env);
    await generations(env);
    await outage(env);
    await lostSwitchRange(env);
    await replaceDamaged(env);
  },
  undefined,
  undefined,
  process.argv[2] === "--pit" ? undefined : upgradeSearch,
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
