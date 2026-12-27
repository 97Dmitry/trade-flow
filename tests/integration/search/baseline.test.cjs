require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { round } = require("../../support/platform-round.cjs");
const { corpus, queries, hash, seed } = require("./corpus.cjs");

async function baseline() {
  const f = await round({ start: Date.now() });

  try {
    await seed(f);
    assert.equal(corpus.length, 1000);
    assert.equal(queries.length, 80);
    console.log("corpus sha256:", hash);

    for (const q of ["сервер", "серверы", "серверов", "R740", "R-740", "R 740", "Р740", "R740xd"]) {
      const result = await f.request(
        1,
        "/auctions?maxPriceMinor=10000&limit=100&q=" + encodeURIComponent(q),
      );

      console.log(
        q,
        result.items.length,
        result.items.slice(0, 3).map((i) => i.title),
      );
      if (q.startsWith("сервер")) assert.equal(result.items.length, 50);
    }

    const a = await f.request(
      1,
      "/auctions?sort=price_asc&limit=10&city=" + encodeURIComponent("АЗА"),
    );

    assert.deepEqual(
      a.items.map((i) => i.id),
      corpus
        .filter((d) => d.city === "Казань")
        .slice(0, 10)
        .map((d) => d.id),
    );
    assert.ok(a.nextCursor);
  } finally {
    await f.close();
  }
}

baseline().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
