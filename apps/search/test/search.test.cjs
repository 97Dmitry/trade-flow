const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { modelKeys } = require("../dist/domain/normalize-model.js");
const { documentOf, bulkBody } = require("../dist/application/index-documents.js");
const { BulkWriter } = require("../dist/infrastructure/opensearch/bulk-writer.js");
const { SearchNode, SearchFailure } = require("../dist/infrastructure/opensearch/client.js");
const { validQuery, validResult } = require("@tradeflow/contracts/search");

test("SE-01: русские слова, буквенные варианты и граница цифрового кода", () => {
  for (const text of ["R 740", "r-740", "R740", "Р740", "сервер Р-740 в сборе"])
    assert(modelKeys(text).includes("R740"), text);
  assert.deepEqual(modelKeys("Серверы для теста 740"), []);
  assert.deepEqual(modelKeys("R740xd"), ["R740XD"]);
  assert(!modelKeys("R741").includes("R740"));
});
test("SE-05: внутренний контракт отклоняет DSL, имена индексов и лишние поля результата", () => {
  const q = { limit: 10, sort: "newest", cutAt: new Date().toISOString() };

  assert(validQuery(q));
  for (const bad of [
    { index: "*" },
    { query: { match_all: {} } },
    { limit: 101 },
    { sort: "_id" },
    { sort: "relevance" },
    { maxPriceMinor: "01" },
    { minPriceMinor: "11", maxPriceMinor: "10" },
    { continuation: "!" },
  ])
    assert(!validQuery({ ...q, ...bad }));
  const row = { id: randomUUID(), version: "3" };
  const result = { items: [row], next: null, freshness: "caught_up", measuredAt: q.cutAt };

  assert(validResult(result));
  for (const items of [
    [row, row],
    [{ ...row, owner: "leak" }],
    [{ ...row, version: "9223372036854775808" }],
  ])
    assert(!validResult({ ...result, items }));
});
test("SE-02: свежесть требует проверенного поколения, известной границы и ограниченного возраста", async () => {
  const { Freshness } = require("../dist/application/freshness.js");
  const stamp = Date.now();
  const good = {
    generation: "g0001",
    lastVerifiedAt: new Date(stamp).toISOString(),
    freshness: "caught_up",
    gaps: [],
    oldestPendingSeconds: 0,
    measuredAt: new Date(stamp).toISOString(),
  };

  for (const invalid of [
    { lastVerifiedAt: null },
    { gaps: ["RANGE_LOST"] },
    { oldestPendingSeconds: 6 },
    { freshness: "unknown" },
    { measuredAt: "2000-01-01T00:00:00Z" },
  ]) {
    const state = new Freshness(async () => ({ ...good, ...invalid }));

    await assert.rejects(state.read(), /SEARCH_STALE/);
  }

  let current = stamp;
  const delayed = new Freshness(
    async () => ({ ...good, measuredAt: new Date(current).toISOString(), freshness: "lagging" }),
    () => current,
  );

  await delayed.read();
  current += 5100;
  await assert.rejects(delayed.read(), /SEARCH_STALE/);
});

function event(version) {
  return {
    eventId: randomUUID(),
    auctionId: randomUUID(),
    eventType: "AuctionSearchDocumentChanged",
    aggregateVersion: version,
    schemaVersion: 1,
    occurredAt: "2026-12-26T10:00:00.000Z",
    data: { visible: false },
  };
}

test("SE-03: внешний номер версии передаётся целым без округления, закрытый маркер минимален", () => {
  for (const v of ["9007199254740993", "9223372036854775807"]) {
    const d = documentOf(event(v));

    assert.deepEqual(Object.keys(d).sort(), ["auctionId", "contentHash", "versionText", "visible"]);
    const raw = bulkBody([d]);

    assert(raw.includes(`"version":${v}`));
    assert(raw.includes('"version_type":"external"'));
  }

  for (const n of ["-5", "0", "9223372036854775808", "0.5", "01"])
    assert.throws(() => documentOf(event(n)));
  const unsafe = event("7");

  unsafe.data.ownerId = randomUUID();
  assert.throws(() => documentOf(unsafe));
});
test("SE-04: после частичного отказа повторяется только 429, неожиданный размер ответа останавливает пакет", async () => {
  const batch = [event("2"), event("3")].map(documentOf);
  const sent = [];
  const client = {
    async request(_method, _path, body) {
      sent.push(body);

      return {
        items: (sent.length === 1 ? [201, 429] : [201]).map((status) => ({ index: { status } })),
      };
    },
  };

  await new BulkWriter(client, "g0001").write(batch);
  assert.equal(sent.length, 2);
  assert(!sent[1].includes(batch[0].auctionId));
  assert(sent[1].includes(batch[1].auctionId));
  await assert.rejects(new BulkWriter(client, "g0001").write(batch), /BULK_INCOMPLETE/);
});

test("Отмена запроса OpenSearch передаёт ошибку только вызывающему коду", async () => {
  const controller = new AbortController();
  const { promise, reject } = Promise.withResolvers();
  // Как в клиенте OpenSearch, abort() возвращает сам отклонённый запрос.
  const request = Object.assign(promise, {
    abort() {
      reject(new Error("Request aborted"));

      return this;
    },
  });
  const node = Object.create(SearchNode.prototype);

  node.client = { transport: { request: () => request } };
  const pending = node.request("GET", "/", undefined, controller.signal);

  controller.abort();

  await assert.rejects(pending, SearchFailure);
  // EventTarget передаёт необработанное отклонение в следующий такт.
  await new Promise(setImmediate);
});
