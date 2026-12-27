require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { variant } = require("./corpus.cjs");
const { rig } = require("./rig.cjs");
const { search } = require("../../support/apps.cjs");

const { queryBody } = search("./dist/infrastructure/opensearch/query-builder.js");
const assignment = process.argv[2] ?? "original";
const { corpus, queries, hash } = variant(assignment);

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
    leader: scores[0] ?? 0,
    hit: first >= 0,
    found: results.length > 0,
  };
}

function summary(rows) {
  const positive = rows.filter((r) => r.kind !== "empty");
  const negative = rows.filter((r) => r.kind === "empty");
  const latency = rows.map((r) => r.ms).sort((a, b) => a - b);
  const models = rows.filter((r) => r.kind === "model");

  return {
    n: rows.length,
    ndcg: average(positive.map((r) => r.ndcg)),
    mrr: average(positive.map((r) => r.mrr)),
    falsePositive: negative.filter((r) => r.found).length / negative.length,
    exactFirst: models.filter((r) => r.leader === 2).length,
    modelHits: models.filter((r) => r.hit).length,
    pairs: models.filter((r) => r.tied !== null).length,
    ties: models.filter((r) => r.tied).length,
    leaders: Object.fromEntries(models.map((r) => [r.q, r.leader])),
    p95ms: latency[Math.ceil(latency.length * 0.95) - 1],
  };
}

// Баллы получаем после замера API. Для отсутствующей пары равенство не определено.
async function equalScores({ f, admin, first }, row) {
  const { q, grades, engine, order } = row;
  const pair = Object.keys(grades);
  let ranks;

  if (engine === "postgres") {
    ranks = await f.rows(
      `
      WITH ranked AS (
        SELECT id, to_tsvector('russian', coalesce(title, '') || ' ' || coalesce(description, '')) AS words
        FROM auctions
        WHERE id = ANY($2::uuid[])
          AND status = 'PUBLISHED'
          AND start_minor <= 10000
      )
      SELECT id, ts_rank_cd(words, plainto_tsquery('russian', $1)) AS score
      FROM ranked
      WHERE words @@ plainto_tsquery('russian', $1)
       ORDER BY score DESC, id DESC
    `,
      [q, pair],
    );
  } else {
    const body = queryBody({ q, limit: 10, sort: "relevance", maxPriceMinor: "10000" });
    const { hits } = await admin.request("POST", `/${first.index}/_search`, body);

    ranks = hits.hits
      .filter((hit) => pair.includes(hit._id))
      .map((hit) => ({ id: hit._id, score: hit._score }));
  }

  assert.deepEqual(
    ranks.map((r) => r.id),
    order.filter((id) => pair.includes(id)),
  );
  if (ranks.length !== 2) return null;
  assert(ranks.every((r) => Number.isFinite(r.score)));

  return ranks[0].score === ranks[1].score;
}

async function evaluate(context) {
  const { f, first } = context;

  assert.equal(new Set(corpus.map((d) => d.id)).size, 1000);
  assert.equal(queries.length, 80);
  const comparison = { assignment, hash, train: {}, test: {} };
  const ids = new Set(corpus.map((d) => d.id));
  const measurements = [];
  const engines = ["postgres", "opensearch"];

  console.log("SE-09 corpus sha256:", hash);
  const version = await first.verify();
  const saved = await f.rows(
    `
    SELECT id, title, description, city
    FROM auctions
    WHERE id = ANY($1::uuid[])
    ORDER BY id
  `,
    [[...ids]],
  );

  assert.deepEqual(
    saved,
    corpus.toSorted((a, b) => a.id.localeCompare(b.id)),
  );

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

      measurements.push({
        engine,
        kind,
        split,
        q,
        ms,
        grades,
        order: items.map((item) => item.id),
        ...score(items, grades),
      });
    }
  }

  for (const row of measurements)
    if (row.kind === "model") row.tied = await equalScores(context, row);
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

  for (const split of ["train", "test"]) {
    const { pairs, ties, exactFirst } = comparison[split].opensearch;

    assert(pairs >= 9, "В выдаче должны остаться оба документа пары");
    assert.equal(ties, 0, "Товар и крепление получили одинаковый балл");
    assert.equal(exactFirst, pairs, "Основной товар должен опережать крепление");
  }

  const accessory = await read("opensearch", "крепление S-350");
  const training = queries.find((row) => row.split === "train" && row.q === "S-350");

  assert.equal(training.grades[accessory.items[0]?.id], 1, "Явный поиск крепления");
  assert(opensearch.ndcg >= postgres.ndcg, "nDCG ниже FTS; оставить postgres");
  assert(opensearch.exactFirst >= 9, "Недостаточно точных кодов; оставить postgres");
  assert.equal(opensearch.falsePositive, 0);
}

rig(evaluate, undefined, corpus).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
