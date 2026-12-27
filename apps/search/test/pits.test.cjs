const test = require("node:test");
const assert = require("node:assert/strict");
const { CatalogSnapshots } = require("../dist/infrastructure/opensearch");
const { physical } = require("../dist/domain");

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
