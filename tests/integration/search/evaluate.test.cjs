require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { corpus, queries, hash } = require("./corpus.cjs");
const { rig } = require("./rig.cjs");

const average = (values) => values.reduce((a, b) => a + b, 0) / values.length;
const dcg = (grades) =>
  grades.slice(0, 10).reduce((s, g, i) => s + (2 ** g - 1) / Math.log2(i + 2), 0);

function score(results, grades) {
  const ideal = dcg(Object.values(grades).sort((a, b) => b - a));
  const scores = results.map(({ id }) => grades[id] ?? 0);
  const first = scores.findIndex((g) => g > 0);

  return {
    ndcg: ideal ? dcg(scores) / ideal : null,
    mrr: first === -1 ? 0 : 1 / (1 + first),
    exact: scores[0] === 2,
    found: results.length > 0,
  };
}

function summary(rows) {
  const positive = rows.filter((r) => r.kind !== "empty");
  const negative = rows.filter((r) => r.kind === "empty");
  const latency = rows.map((r) => r.ms).sort((a, b) => a - b);

  return {
    n: rows.length,
    ndcg: average(positive.map((r) => r.ndcg)),
    mrr: average(positive.map((r) => r.mrr)),
    falsePositive: negative.filter((r) => r.found).length / negative.length,
    exactFirst: rows.filter((r) => r.kind === "model" && r.exact).length,
    p95ms: latency[Math.ceil(latency.length * 0.95) - 1],
  };
}

async function evaluate({ f, first }) {
  assert.equal(hash, "a3c6ca9daa667b679e03c06d34f3fd21b8646fd6cb2891eba6922f2efcfba0c6");
  assert.equal(new Set(corpus.map((d) => d.id)).size, 1000);
  assert.equal(queries.length, 80);
  const comparison = { train: {}, test: {} };
  const ids = new Set(corpus.map((d) => d.id));
  const measurements = [];
  const engines = ["postgres", "opensearch"];

  console.log("SE-09 corpus sha256:", hash);
  const version = await first.verify();

  // Один неизменяемый снимок. Порядок движков чередуется; не включаем прогрев в p95.
  async function read(engine, q) {
    process.env.CATALOG_ENGINE = engine;
    const path =
      "/auctions?" +
      new URLSearchParams({ q, limit: 10, sort: "relevance", maxPriceMinor: "10000" });
    const time = performance.now();
    const page = await f.request(1, path);
    const ms = performance.now() - time;

    assert.equal(page.source, engine);
    assert.equal(page.degradation, null);
    assert(page.items.length <= 10 && page.items.every((item) => ids.has(item.id)));
    assert.equal(new Set(page.items.map((item) => item.id)).size, page.items.length);

    return { ms, items: page.items };
  }

  for (const engine of engines) await read(engine, "оборудование");

  for (const [i, { q, kind, split, grades }] of queries.entries()) {
    for (const engine of i % 2 ? engines.toReversed() : engines) {
      const { ms, items } = await read(engine, q);

      measurements.push({ engine, kind, split, q, ms, ...score(items, grades) });
    }
  }

  assert.deepEqual(await first.verify(), version);

  for (const split of ["train", "test"]) {
    for (const engine of engines) {
      const rows = measurements.filter((r) => r.split === split && r.engine === engine);
      for (const kind of ["words", "model", "both", "empty"])
        assert.equal(rows.filter((r) => r.kind === kind).length, 10);
      comparison[split][engine] = summary(rows);
    }
  }

  console.log("SE-09", JSON.stringify(comparison));
  const { postgres, opensearch } = comparison.test;

  assert(opensearch.ndcg >= postgres.ndcg, "nDCG ниже FTS; оставить postgres");
  assert(opensearch.exactFirst >= 9, "Недостаточно точных кодов; оставить postgres");
  assert.equal(opensearch.falsePositive, 0);
  console.log("TF-CHECK tests/integration/search/evaluate.test.cjs#evaluate");
}

rig(evaluate).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
