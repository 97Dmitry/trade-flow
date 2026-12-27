require("../../support/database.cjs");
const { opensearch } = require("../../support/opensearch.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { round } = require("../../support/platform-round.cjs");
const { search } = require("../../support/apps.cjs");

const { documentOf } = search("./dist/application/index-documents.js");
const { BulkWriter } = search("./dist/infrastructure/opensearch/bulk-writer.js");
const { rig } = require("./rig.cjs");
const { until } = require("../../support/platform-round.cjs");
const { api } = require("../../support/apps.cjs");
const { corpus } = require("./corpus.cjs");

async function shadow({ f, first, lookup, status, publish }) {
  assert.equal((await status.post("status", {})).generation, "g0002");
  assert.deepEqual((await lookup({ q: "ZX909" })).items, []);

  for (const q of ["R-740", "R 740", "Р740", "r740"]) {
    const result = await lookup({ q, sort: "relevance", maxPriceMinor: "10000" });

    assert.deepEqual(
      result.items,
      [500, 501].map((i) => ({ id: corpus[i].id, version: "2" })),
    );
    assert.deepEqual(Object.keys(result).sort(), ["freshness", "items", "measuredAt", "next"]);
  }

  assert.deepEqual(
    (await lookup({ q: "R740xd", sort: "relevance" })).items.map((i) => i.id),
    [corpus[502].id],
  );
  await f.request(1, "/auctions?sort=evil", "GET", undefined, 400);
  await f.request(1, "/auctions?limit=101", "GET", undefined, 400);
  await f.request(1, "/auctions?minPriceMinor=12&maxPriceMinor=11", "GET", undefined, 400);
  await f.request(1, "/auctions", "GET", undefined, 404, {
    "x-organization-id": f.accounts[0].orgId,
  });
  const sql = await f.request(1, "/auctions?q=R-740&sort=relevance&maxPriceMinor=10000");

  assert.equal(sql.source, "postgres");
  assert.equal(sql.items.length, 0);
  const { metrics } = api("@tradeflow/platform");

  await until(
    async () =>
      (await metrics.searchOutcome.get()).values.some(
        (row) => row.labels.outcome === "shadow_different" && row.value === 1,
      ),
    "shadow result",
  );
  assert.deepEqual((await f.request(1, "/auctions?q=ZX909")).items, []);
  const category = (await f.request(1, "/auctions?q=R740&maxPriceMinor=10000")).items[0].category;
  const { code } = (await f.request(1, "/categories")).items.find((c) => c.label === category);

  for (const [delta, phase] of [
    [-1, "SCHEDULED"],
    [0, "LIVE"],
    [3599999, "LIVE"],
    [3600000, "SETTLING"],
  ]) {
    f.clock(f.start + delta);

    for (const params of [
      { phase },
      { city: "АЗА" },
      { city: "*?" },
      { category: code },
      { category: "nothing" },
      { minPriceMinor: "0", maxPriceMinor: "9999" },
      { minPriceMinor: "10001", maxPriceMinor: "11000" },
    ]) {
      const filter = {
        sort: "price_asc",
        q: "серверов",
        minPriceMinor: "10000",
        maxPriceMinor: "10000",
        ...params,
      };
      const expected = await f.request(1, "/auctions?" + new URLSearchParams(filter));
      const found = await lookup(filter, f.start + delta);

      assert.deepEqual(
        found.items.map((i) => i.id),
        expected.items.map((i) => i.id),
        JSON.stringify(filter),
      );
      if (params.phase)
        assert(expected.items.length === 25 && expected.items.every((i) => i.phase === phase));
    }
  }

  console.log("SE-01 SE-02 SE-05: JWT, shadow, 28 SQL comparisons OK");
  const crash = first.start(true);

  f.clock(f.start + 10000);
  await f.bid(1, "10000000");
  await publish();
  const timer = setTimeout(() => crash.kill("SIGTERM"), 35000);
  const exit = await crash.done;

  clearTimeout(timer);
  assert.equal(exit[1], "SIGKILL");
  assert.equal((await first.read(f.auctionId)).effectiveMinor, 10000000);
  assert((await first.lag()).some((p) => p.lag === "1"));
  first.proc = first.start();
  await first.fence();
  assert((await first.lag()).every((p) => p.lag === "0"));
  await first.verify();
  assert(
    (await lookup({ minPriceMinor: "10000000" }, f.start + 10000)).items.some(
      (i) => i.id === f.auctionId && i.version === "3",
    ),
  );
  console.log("SE-04: SIGKILL after bulk, restart, contiguous offsets OK");
  const at = f.start + 10000;
  const filter = { q: "R-740", minPriceMinor: "10000000", maxPriceMinor: "10000000" };
  const ids = (await lookup(filter, at)).items.map((i) => i.id);

  assert.deepEqual(ids, [f.auctionId]);
  await f.bid(2, "10500000");
  const auction = f.app.get(api("@tradeflow/auction").AuctionQueries);
  const { actorId, orgId } = f.accounts[1];
  const hydrate = (query, company = orgId) =>
    auction.hydrate(ids, query, new Date(at), actorId, { id: company, role: "OWNER" });

  assert.deepEqual(await hydrate(filter), []);
  assert.deepEqual(await hydrate({}, f.accounts[0].orgId), []);
  assert.deepEqual(
    (await hydrate({ q: filter.q })).map((i) => i.amountMinor),
    ["10500000"],
  );
  await publish();
  await first.fence();
  await first.verify();
  const { catalogBrowser } = await import("../../e2e/search.mjs");

  await catalogBrowser(f);
}

async function replay(admin, writer, reader, index) {
  const f = await round();

  try {
    await f.bid(1, "10000000");
    f.clock(f.start + 143000);
    assert.equal((await f.closeNext()).outcome, "SOLD");
    const events = (
      await f.rows(
        `
          SELECT payload
          FROM integration_events
          WHERE stream = 'search-documents'
            AND aggregate_id = $1
          ORDER BY aggregate_version
        `,
        [f.auctionId],
      )
    ).map((r) => r.payload);

    assert.equal(events.length, 3);
    const [published, bid, closed] = events.map(documentOf);

    assert.equal(closed.visible, false);
    assert.equal(bid.effectiveMinor, "10000000");
    const bulk = new BulkWriter(writer, "g0001");
    const load = async (id) => (await admin.request("GET", `/${index}/_doc/${id}`))._source;

    await bulk.write([published, bid]);
    const stored = await load(f.auctionId);

    assert.deepEqual(Object.keys(stored).sort(), Object.keys(bid).sort());
    assert(!JSON.stringify(stored).includes(f.accounts[1].orgId));
    await bulk.write([closed, bid, closed, published]);
    assert.deepEqual(await load(f.auctionId), closed);
    await assert.rejects(
      bulk.write([documentOf({ ...events[1], aggregateVersion: closed.versionText })]),
      /VERSION_COLLISION/,
    );

    for (const aggregateVersion of ["9007199254740993", "9223372036854775807"]) {
      const d = documentOf({ ...events[2], auctionId: randomUUID(), aggregateVersion });

      await bulk.write([d, d]);
      assert.deepEqual(await load(d.auctionId), d);
    }

    await assert.rejects(
      reader.request(
        "POST",
        `/${index}/_bulk`,
        require("../../../apps/search/dist/application/index-documents.js").bulkBody([closed]),
      ),
      /403/,
    );
    await assert.rejects(writer.request("POST", `/${index}/_search`, { size: 1 }), /403/);
    await assert.rejects(
      admin.request("PUT", `/${index}/_doc/${randomUUID()}`, { ownerId: "private" }),
      /400/,
    );
    console.log("SE-03 SE-05: replay, external long, strict mapping, roles OK");
    await f.request(1, "/auctions?q=R-740&sort=relevance");
  } finally {
    await f.close();
  }
}

async function main() {
  const os = await opensearch(process.env.TF_RUN);

  try {
    const { SearchNode } = require("../../../apps/search/dist/infrastructure/opensearch/client.js");
    const { bootstrap } = require("../../../apps/search/dist/infrastructure/opensearch/aliases.js");
    const admin = new SearchNode(os.env("admin"));
    const writer = new SearchNode(os.env("writer"));
    const reader = new SearchNode(os.env("reader"));

    try {
      const index = await bootstrap(admin, os.env("admin"));
      const analyzed = await admin.request("POST", "/tradeflow-auctions-v001-000001/_analyze", {
        field: "title",
        text: "сервер серверы серверов",
      });

      assert.equal(new Set(analyzed.tokens.map((t) => t.token)).size, 1);
      assert.equal(analyzed.tokens.length, 3);
      await replay(admin, writer, reader, index);
      console.log("TF-CHECK tests/integration/search/search.test.cjs#replay");
      await rig(shadow, os);
      console.log("TF-CHECK tests/integration/search/search.test.cjs#shadow");
    } finally {
      await Promise.all([admin.close(), writer.close(), reader.close()]);
    }
  } finally {
    os.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
