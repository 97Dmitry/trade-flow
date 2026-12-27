require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdtemp, rm } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { cli, api } = require("../../support/apps.cjs");
const { clickhouse } = require("../../support/clickhouse.cjs");
const { broker } = require("../../support/broker.cjs");
const { round, url, flush } = require("../../support/platform-round.cjs");

const { bootstrapTopics, capture, bootstrapData, waitForFence, verifyAnalytics, projectionTopics } =
  cli("@tradeflow/platform/cli");
const { kafkaAdmin, partitionVector, groupLag } = api("@tradeflow/platform");

async function recover(ch, k, dir) {
  assert.equal(typeof verifyAnalytics, "function");
  const db = url("operator");
  const auth = k.auth("analytics");
  const admin = kafkaAdmin(auth);
  const resources = [];
  const key = randomUUID() + randomUUID();
  const infos = new Map();

  async function build(gen, overlap) {
    ch.control(gen, "migrate");
    const path = join(dir, gen);
    const { hash } = await capture(db, auth, "analytics", path);
    const group = await bootstrapData(db, auth, "analytics", gen, path, hash, async (part) => {
      if (overlap) await overlap();
      ch.control(gen, "import", [], {
        events: part.events.filter((e) => e.eventType !== "AuctionSearchDocumentChanged"),
        baseline: part.baseline,
      });
    });
    const reader = ch.consumer(k, gen);

    resources.push(() => reader.stop());
    const server = await ch.serve(gen, key);

    resources.push(() => server.close());
    infos.set(gen, { group, path, hash, server });
  }

  const verify = (gen, activate = false, change = (v) => v) =>
    verifyAnalytics(
      db,
      auth,
      gen,
      async (expected) => ch.control(gen, "reconcile", [], change(expected)),
      activate,
    );
  const select = (gen) =>
    Object.assign(process.env, {
      ANALYTICS_ENABLED: "true",
      ANALYTICS_KEY: key,
      ANALYTICS_GENERATION: gen,
      ANALYTICS_URL: infos.get(gen).server.address,
    });

  async function fence(gen) {
    const { group, path, hash } = infos.get(gen);

    return waitForFence(db, auth, "analytics", group, path, hash);
  }

  try {
    await bootstrapTopics(k.auth("ddl"));
    await build("g0001");
    await verify("g0001", true);
    select("g0001");
    const f = await round();

    resources.push(() => f.close());
    const report = () =>
      f.request(
        1,
        "/analytics/summary?" +
          new URLSearchParams({
            from: new Date(f.start).toISOString(),
            to: new Date(f.start + 200000).toISOString(),
          }),
      );

    f.clock(f.start + 10000);
    await f.bid(1, "10000000");
    await flush(k);
    const initial = await fence("g0001");
    const live = infos.get("g0001").group;
    const before = await groupLag(admin, live, initial);

    assert.ok(before.some((p) => BigInt(p.committed) > 0n));
    await build("g0002", async () => {
      f.clock(f.start + 40000);
      await f.bid(2, "10500000");
      await flush(k);
      assert.equal((await report()).meta.generation, "g0001");
    });
    f.clock(f.start + 112000);
    await f.bid(1, "11000000");
    await assert.rejects(verify("g0002", true), /QUEUE_NOT_EMPTY/);
    f.clock(f.start + 143000);
    const sale = await f.closeNext();

    assert.deepEqual([sale.auctionId, sale.outcome], [f.auctionId, "SOLD"]);
    await flush(k);
    await Promise.all([fence("g0002"), fence("g0001")]);
    const target = await partitionVector(admin, projectionTopics("analytics"));
    const after = await groupLag(admin, live, target);

    for (const [i, p] of after.entries()) {
      assert.equal(p.lag, "0");
      assert.ok(BigInt(p.committed) >= BigInt(before[i].committed));
    }

    await assert.rejects(
      verify("g0002", true, (v) => {
        v.deals[0].amountMinor = "1";

        return v;
      }),
      /deal:/,
    );
    const active = async () =>
      (
        await f.rows(
          `
            SELECT generation
            FROM projection_runs
            WHERE state = 'active'
              AND consumer = 'analytics'
          `,
        )
      ).map((r) => r.generation);

    assert.deepEqual(await active(), ["g0001"]);

    for (const gen of ["g0002", "g0001"]) {
      const checked = await verify(gen, true);

      assert.deepEqual([checked.bids, checked.deals, checked.lots], [3, 1, 1]);
      assert.ok(checked.reports >= 3);
      assert.deepEqual(await active(), [gen]);
      select(gen);
      const r = await report();

      assert.equal(r.meta.generation, gen);
      assert.equal(r.data.purchases.sumMinor, "11000000");
      assert.equal(r.data.winRatePercent, 100);
      assert.equal(ch.control(gen, "inspect").bids.length, 3);
    }

    assert.equal(
      (await f.rows("SELECT count(*)::int n FROM projection_runs WHERE state = 'retained'"))[0].n,
      1,
    );
    console.log(
      "AN-06: 2 live groups, overlapping bid, 3 bids, 1 deal, verified switch and rollback",
    );
  } finally {
    await admin.close();
    for (const stop of resources.reverse()) await stop();
  }
}

async function main() {
  const dir = await mkdtemp(join(tmpdir(), "tf-analytics-"));

  try {
    const ch = await clickhouse(process.env.TF_RUN);

    try {
      const k = await broker(process.env.TF_RUN);

      try {
        await recover(ch, k, dir);
      } finally {
        k.close();
      }
    } finally {
      ch.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  console.log("TF-CHECK tests/integration/analytics/recovery.test.cjs#recover");
}

main().catch((error) => {
  console.error(error.stderr?.toString().slice(-500) || error);
  process.exitCode = 1;
});
