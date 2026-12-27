const test = require("node:test");
const assert = require("node:assert/strict");
const { CatalogSnapshots } = require("../dist/infrastructure/opensearch");
const { physical } = require("../dist/domain");

test("SE-06: остановка реплики сохраняет выданный PIT и отменяет открытие", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const index = physical("g0001");
  const removed = [];
  const opening = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let created = 0;
  const node = {
    async request(method, path, body) {
      if (method === "GET") return { [index]: {} };
      if (method === "DELETE") return removed.push(...body.pit_id);

      if (path.includes("point_in_time")) {
        assert.match(path, /keep_alive=65s/);
        const id = ++created;

        if (id === 2) {
          opening.resolve();
          await finish.promise;
        }

        return { pit_id: String(id), _shards: { failed: 0 } };
      }

      assert.equal(body.pit.keep_alive, undefined);
      const hits = ["a", "b"].map((id, i) => ({
        _index: index,
        _source: { auctionId: id, versionText: "1" },
        sort: [i, id],
      }));

      return { hits: { hits }, timed_out: false, _shards: { failed: 0 } };
    },
  };
  const a = new CatalogSnapshots(node, 2);
  const b = new CatalogSnapshots(node);
  const lookup = (reader, continuation) =>
    reader.lookup(
      { sort: "ending_soon", limit: 1, cutAt: new Date().toISOString(), continuation },
      "g0001",
      new AbortController().signal,
    );
  const issued = await lookup(a);
  const race = lookup(a);

  await opening.promise;
  await assert.rejects(lookup(a), /PIT_LIMIT/);
  const closing = a.close();

  finish.resolve();
  await assert.rejects(race, /SHUTDOWN|AbortError/);
  await closing;
  await a.close();
  await assert.rejects(lookup(a), /SHUTDOWN|AbortError/);
  assert.deepEqual(removed, ["2"]);
  t.mock.timers.tick(59000);
  const next = await lookup(b, issued.next);

  assert.equal(next.next, issued.next);
  t.mock.timers.tick(1000);
  await assert.rejects(lookup(b, next.next), /SEARCH_CURSOR_EXPIRED/);
  await b.close();
  assert.equal(created, 2);
  assert.deepEqual(removed, ["2"]);
});

test("SE-06: создание, отмена и повтор не оставляют лишних PIT", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  let created = 0;
  const removed = [];
  let mode = "failed";
  let abort;
  const index = physical("g0001");
  const reader = new CatalogSnapshots(
    {
      async request(method, path, body) {
        if (method === "GET") return { [index]: {} };
        if (method === "DELETE") return removed.push(...body.pit_id);

        if (path.includes("point_in_time")) {
          if (mode === "failed") throw Error("not created");

          return { pit_id: `p${++created}`, _shards: { failed: Number(mode === "partial") } };
        }

        if (mode === "cancel") abort.abort();

        const hits = ["a", "b"].map((id, i) => ({
          _index: index,
          _source: { auctionId: id, versionText: "1" },
          sort: [i, id],
        }));

        return {
          hits: { hits: mode === "last" ? [] : hits },
          _shards: { failed: 0 },
          timed_out: false,
        };
      },
    },
    1,
  );

  const lookup = (continuation) => {
    abort = new AbortController();

    return reader.lookup(
      { sort: "ending_soon", limit: 1, cutAt: new Date().toISOString(), continuation },
      "g0001",
      abort.signal,
    );
  };

  await assert.rejects(lookup(), /not created/);
  mode = "partial";
  await assert.rejects(lookup(), /PARTIAL_PIT/);
  mode = "cancel";
  await assert.rejects(lookup(), { name: "AbortError" });
  mode = "last";
  assert.equal((await lookup()).next, null);
  assert.deepEqual(removed, ["p1", "p2", "p3"]);
  mode = "ok";
  const { next } = await lookup();

  assert(next);
  mode = "last";
  t.mock.timers.tick(45000);
  for (let i = 0; i < 2; i++) assert.equal((await lookup(next)).next, null);
  await assert.rejects(lookup(), /PIT_LIMIT/);
  t.mock.timers.tick(15000);
  assert.deepEqual(removed, ["p1", "p2", "p3", "p4"]);
  await assert.rejects(lookup(next), /SEARCH_CURSOR_EXPIRED/);
  await lookup();
  assert.equal(created, 5);
});
