require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { mkdtemp, rm } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { cli, api } = require("../../support/apps.cjs");
const { clickhouse } = require("../../support/clickhouse.cjs");
const { broker } = require("../../support/broker.cjs");
const { round, url, flush } = require("../../support/platform-round.cjs");
const { whenPending } = require("../../support/pending-delivery.cjs");

const { bootstrapTopics, capture, bootstrapData, waitForFence, verifyAnalytics, projectionTopics } =
  cli("@tradeflow/platform/cli");
const { kafkaAdmin, partitionVector, groupLag, projectionControl, ProjectionClient } =
  api("@tradeflow/platform");
const { replacement, missingSource } = require("../../support/replacement.cjs");

async function auctionEvents(f) {
  const rows = await f.rows(
    `
    SELECT payload
    FROM integration_events
    WHERE aggregate_id = $1
      AND stream IN ('auctions', 'settlements')
    ORDER BY aggregate_version, stream
  `,
    [f.auctionId],
  );

  return rows.map((r) => r.payload);
}

async function operatorMismatch(ch, db, auth, active, generation, expected) {
  const { analytics } = await import("../../../scripts/analytics.mjs");
  const onlySlice = generation === "g0002";
  const stack = {
    analytics: { known: ["g0001", "g0002"], active: "g0001" },
    compose(args) {
      const at = args.indexOf("analytics-verify");

      assert(at > 0);
      const result = spawnSync(
        process.execPath,
        [
          "--require",
          join(__dirname, "control-transport.cjs"),
          "apps/cli/dist/main.js",
          ...args.slice(at + 1),
        ],
        {
          env: {
            TF_RUN: process.env.TF_RUN,
            TF_SLICE: onlySlice ? "1" : "0",
            OPERATOR_DATABASE_URL: db,
            KAFKA_USERNAME: "analytics",
            KAFKA_BROKERS: auth.bootstrapBrokers.join(","),
            KAFKA_PASSWORD: auth.password,
            ...ch.credentials(generation, "reader"),
          },
          encoding: "utf8",
          timeout: 30000,
        },
      );

      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      const [line, code, end] = result.stderr.split("\n");

      assert.equal(code, "Command failed: ANALYTICS_MISMATCH");
      assert.equal(end, "");
      const mismatch = JSON.parse(line);

      assert.equal(mismatch.code, "ANALYTICS_MISMATCH");
      assert.equal(mismatch.truncated, false);
      assert.deepEqual(mismatch.details, [...new Set(mismatch.details)].sort());
      for (const pattern of expected) assert(mismatch.details.some((key) => pattern.test(key)));

      if (onlySlice) {
        assert.equal(mismatch.details.length, 1);
        assert.equal(mismatch.gaps + mismatch.conflicts, 0);
      }

      throw Error("CHECK_REFUSED");
    },
  };

  assert.throws(() => analytics(stack, onlySlice ? "switch" : "verify", "g0002"), /CHECK_REFUSED/);
  assert.equal(stack.analytics.active, "g0001");
  assert.deepEqual(await active(), ["g0001"]);
}

async function dimensions(ch, f, db, auth, active) {
  const events = await auctionEvents(f);
  const original = events.find((e) => e.eventType === "DealSettled");

  assert.equal(original.data.settledAt, "2025-01-31T23:59:59.999Z");
  const first = events.find((e) => e.eventType === "BidAccepted");

  await operatorMismatch(ch, db, auth, active, "g0002", [/^control:turnover:/]);
  const mutations = [
    ({ deal, copy }) => {
      const close = copy.find((e) => e.eventType === "AuctionClosed");

      deal.occurredAt = deal.data.settledAt = "2025-02-01T00:00:00.000Z";
      close.occurredAt = close.data.closedAt = deal.occurredAt;
    },
    ({ bid }) => {
      bid.data.snapshot.categoryCode =
        first.data.snapshot.categoryCode === "tools" ? "parts" : "tools";
    },
    ({ bid }) => {
      bid.data.previousEndsAt = new Date(Date.parse(bid.data.acceptedAt) + 30000).toISOString();
    },
    ({ deal, copy }) => {
      const conflict = structuredClone(deal);

      conflict.eventId = randomUUID();
      conflict.data.amountMinor = "11000001";
      copy.push(conflict);
    },
  ];

  for (const [i, mutate] of mutations.entries()) {
    const isolated = `g010${i}`;
    const copy = structuredClone(events);

    mutate({
      copy,
      deal: copy.find((e) => e.eventType === "DealSettled"),
      bid:
        i === 1
          ? copy.find((e) => e.data.bidId === original.data.winningBidId)
          : copy.find((e) => e.eventType === "BidAccepted"),
    });
    ch.control(isolated, "migrate");
    ch.control(isolated, "import", [], { events: copy });
    const state = ch.control(isolated, "inspect");

    if (i === 3) {
      assert.ok(state.conflicts > 0);
    } else {
      assert.equal(state.conflicts + state.gaps, 0);
      assert.equal(state.deals[0].id, original.data.dealId);
      assert.equal(state.deals[0].amountMinor, "11000000");
    }

    // Реальные позиции g0002 и независимый эталон. Повреждение только в
    // отдельной базе, поданной той же утилите вместо рабочей проекции.
    await assert.rejects(
      verifyAnalytics(
        db,
        auth,
        "g0002",
        async (expected) => ch.control(isolated, "reconcile", [], expected),
        true,
      ),
      i === 0 ? /deal:/ : i === 3 ? /"conflicts":[1-9]/ : /bid:/,
    );
    assert.deepEqual(await active(), ["g0001"]);
    if (i < 3)
      await operatorMismatch(
        ch,
        db,
        auth,
        active,
        isolated,
        [
          [/^deal:/, /^control:turnover:2025-01-31:/, /^control:turnover:2025-02:/],
          [/^bid:/, /^control:turnover:2025-01:tools$/],
          [/^bid:/, /^control:activity:2025-01-31:/],
        ][i],
      );
  }

  console.log("TF-CHECK tests/integration/analytics/recovery.test.cjs#operatorMismatch");
  console.log("TF-CHECK tests/integration/analytics/recovery.test.cjs#dimensions");
  await closingAtBoundary(ch, db, auth, active, events);
  await bidirectional(ch, f, db, auth, active, events);
}

function turnover(ch, gen, f) {
  return ch.control(gen, "summary", [
    f.accounts[0].orgId,
    new Date(f.start).toISOString(),
    new Date(f.start + 600000).toISOString(),
  ]).sales.sumMinor;
}

function duplicateSale(events) {
  const ids = new Map();

  return JSON.parse(JSON.stringify(events), (key, value) => {
    if (!value || !["eventId", "auctionId", "bidId", "dealId", "winningBidId"].includes(key))
      return value;
    if (!ids.has(value)) ids.set(value, randomUUID());

    return ids.get(value);
  });
}

async function bidirectional(ch, f, db, auth, active, events) {
  const duplicate = duplicateSale(events);
  const extra = duplicate.find((e) => e.eventType === "BidAccepted");
  const changes = [
    (copy) => copy.push(...duplicate),
    (copy) => copy.push(extra),
    (copy) => copy.push({ ...copy[0], eventId: randomUUID(), aggregateVersion: "999" }),
    (copy) => {
      copy[0].eventId = randomUUID();
    },
    (_, deal) => {
      deal.data.amountMinor = "11000001";
    },
    (_, deal) => {
      deal.data.winningBidId = extra.data.bidId;
    },
    (_, deal) => {
      deal.occurredAt = deal.data.settledAt = "2025-02-01T00:00:00.000Z";
    },
  ];

  for (const [i, mutate] of changes.entries()) {
    const isolated = `g012${i}`;
    const copy = structuredClone(events);

    mutate(
      copy,
      copy.find((e) => e.eventType === "DealSettled"),
    );
    ch.control(isolated, "migrate");
    ch.control(isolated, "import", [], { events: copy });

    if (i === 0) {
      assert.deepEqual(await f.rows("SELECT sum(amount_minor)::text AS total FROM deals"), [
        { total: "11000000" },
      ]);
      assert.equal(turnover(ch, isolated, f), "22000000");
    }

    await assert.rejects(
      verifyAnalytics(
        db,
        auth,
        "g0002",
        async (expected) => ch.control(isolated, "reconcile", [], expected),
        true,
        true,
      ),
      /MISMATCH|ANALYTICS_/,
    );
    assert.deepEqual(await active(), ["g0001"]);
    assert.equal(process.env.ANALYTICS_GENERATION, "g0001");
  }

  console.log("TF-CHECK tests/integration/analytics/recovery.test.cjs#bidirectional");
}

// Те же идентификаторы событий, ставки и сделка. Меняем только закрытие:
// в режиме продолжающихся торгов его связь со сделкой тоже обязательна.
async function closingAtBoundary(ch, db, auth, active, events) {
  const first = events.find((e) => e.eventType === "BidAccepted").data;
  const changes = [
    ["winningBidId", first.bidId],
    ["currentMinor", "11000001"],
    ["sellerOrgId", first.bidderOrgId],
    ["bidCount", 4],
  ];

  for (const [i, [key, value]] of changes.entries()) {
    const isolated = `g011${i}`;
    const copy = structuredClone(events);
    const closing = copy.find((e) => e.eventType === "AuctionClosed").data;
    const target = key === "winningBidId" ? closing : closing.snapshot;

    assert.notEqual(target[key], value);
    target[key] = value;
    ch.control(isolated, "migrate");
    ch.control(isolated, "import", [], { events: copy });
    const state = ch.control(isolated, "inspect");

    assert.equal(state.conflicts, 0);
    assert.equal(state.gaps, 1, key);
    await assert.rejects(
      verifyAnalytics(
        db,
        auth,
        "g0002",
        async (expected) => ch.control(isolated, "reconcile", [], expected),
        true,
        true,
      ),
      /"gaps":[1-9]/,
      key,
    );
    assert.deepEqual(await active(), ["g0001"]);
  }

  console.log("TF-CHECK tests/integration/analytics/recovery.test.cjs#closingAtBoundary");
}

async function liveAnalytics({ ch, k, f, db, auth, active, fence, verify }) {
  const categoryId = (await f.request(0, "/categories")).items[0].id;
  const concurrent = new Set();

  for (const [i, gen] of ["g0002", "g0001"].entries()) {
    const started = Date.now();
    const open = f.start + 200000 * (i + 1);

    if (i === 1) {
      for (const corrupt of [
        (result) => delete result.proof,
        (result) => result.proof.observed++,
        (result) => result.proof.version++,
        (result) => delete result.proof.additional,
      ]) {
        await assert.rejects(
          verifyAnalytics(
            db,
            auth,
            gen,
            async (expected) => {
              const result = ch.control(gen, "reconcile", [], expected);

              corrupt(result);

              return result;
            },
            true,
            true,
          ),
          /ANALYTICS_/,
        );
        assert.deepEqual(await active(), ["g0002"]);
      }
    }

    f.clock(open);
    const { id } = await f.request(
      0,
      "/auctions",
      "POST",
      {
        title: "Оборудование для склада",
        description: "Доставка оборудования со склада",
        city: "Москва",
        categoryId,
        unit: "шт",
        quantity: 1,
        durationSeconds: 120,
        startMinor: "10000",
        stepMinor: "500",
        startsAt: "now",
      },
      201,
    );

    await f.request(0, `/auctions/${id}/publish`, "POST", { expectedVersion: 1 });
    const [pending] = await f.rows(
      `
      SELECT event_id AS id
      FROM integration_events
      WHERE stream = 'auctions' AND aggregate_id = $1
    `,
      [id],
    );
    const checked = await whenPending(
      pending.id,
      () => flush(k),
      () =>
        verifyAnalytics(
          db,
          auth,
          gen,
          async (expected) => {
            assert(expected.eventIds.includes(pending.id));
            assert.equal(expected.lots.find((l) => l.id === id).status, "PUBLISHED");
            await f.request(1, `/auctions/${id}/bids`, "POST", { amountMinor: "10500" }, 201);
            await f.request(
              2,
              `/auctions/${id}/bids`,
              "POST",
              { amountMinor: i === 0 ? "11000000" : "11000" },
              201,
            );
            f.clock(open + 121000);
            const sale = await f.closeNext();

            assert.deepEqual([sale.auctionId, sale.outcome], [id, "SOLD"]);
            const rows = await f.rows(
              `
        SELECT event_id AS id, payload
        FROM integration_events
        WHERE stream IN ('auctions','settlements')
          AND aggregate_id = $1
          AND NOT (event_id = ANY ($2))
      `,
              [id, expected.eventIds],
            );

            assert.equal(rows.length, 4);
            rows.forEach((row) => concurrent.add(row.id));
            await flush(k);
            await Promise.all([fence("g0001"), fence("g0002")]);
            const current = ch.control(gen, "inspect");

            assert.equal(current.deals.length, expected.deals.length + 1);

            if (!i) {
              assert.equal(turnover(ch, gen, f), "22000000");
              ch.control(gen, "import", [], { events: rows.map((r) => r.payload) });
              assert.equal(turnover(ch, gen, f), "22000000");
            }

            const ddl = kafkaAdmin(k.auth("ddl"));

            try {
              const topic = "tradeflow.auctions.v1";
              const positions = await partitionVector(ddl, [topic]);
              const { partition, offset } = positions.find(
                (p) => BigInt(p.offset) > BigInt(p.first),
              );

              await ddl.deleteRecords({
                topics: [{ name: topic, partitions: [{ partition, offset: BigInt(offset) }] }],
              });
              const rotated = await partitionVector(ddl, [topic]);

              assert.equal(rotated.find((p) => p.partition === partition).first, offset);
              await Promise.all([fence("g0001"), fence("g0002")]);
            } finally {
              await ddl.close();
            }

            return ch.control(gen, "reconcile", [], expected);
          },
          true,
          true,
        ),
    );

    assert.equal(checked.deals, i + 1);
    assert.equal(checked.batches, 1);
    assert.equal(checked.additional, 4);
    console.log(
      `AN-06 ${gen}: additional=${checked.additional} batches=${checked.batches} elapsedMs=${Date.now() - started}`,
    );
    assert.deepEqual(await active(), [gen]);
    assert.ok(Date.now() - started < 90000);
  }

  assert.equal(concurrent.size, 8);

  for (const gen of ["g0001", "g0002"]) {
    const strict = await verify(gen);

    assert.deepEqual([strict.lots, strict.deals, strict.bids], [3, 3, 7]);
  }

  console.log("TF-CHECK tests/integration/analytics/recovery.test.cjs#liveAnalytics");
}

async function recover(ch, k, dir) {
  assert.equal(typeof verifyAnalytics, "function");
  const db = url("operator");
  const auth = k.auth("analytics");
  const admin = kafkaAdmin(auth);
  const resources = [];
  const key = randomUUID() + randomUUID();
  const infos = new Map();
  const secret = randomUUID() + randomUUID();
  const gateway = await projectionControl(
    url("relay"),
    [{ url: url("analytics"), auth, secret }],
    "127.0.0.1",
    0,
  );

  resources.push(() => gateway.close());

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
    const reader = ch.consumer(k, gen, false, {
      PROJECTION_URL: gateway.address,
      PROJECTION_KEY: secret,
    });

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
    const f = await round({ start: Date.parse("2025-01-31T23:59:59.999Z") - 143000 });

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

    await dimensions(ch, f, db, auth, active);

    for (const gen of ["g0002", "g0001"]) {
      const checked = await verify(gen, true);

      assert.deepEqual([checked.bids, checked.deals, checked.lots], [3, 1, 1]);
      assert.ok(checked.reports >= 3);
      assert.equal(checked.controls, 3);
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
    await liveAnalytics({ ch, k, f, db, auth, active, fence, verify });
    const info = (gen) => ({
      gen,
      group: infos.get(gen).group,
      control: new ProjectionClient(gateway.address, secret, "analytics", infos.get(gen).group),
    });

    const current = await replacement({
      f,
      consumer: "analytics",
      source: info("g0001"),
      build: async (gen) => {
        await build(gen);
        await fence(gen);

        return info(gen);
      },
      corrupt: async ({ gen }) => {
        const sum = BigInt(turnover(ch, gen, f));

        ch.control(gen, "import", [], { events: duplicateSale(await auctionEvents(f)) });
        assert.equal(turnover(ch, gen, f), String(sum + 11000000n));
      },
      apply: ({ gen }, request) =>
        verifyAnalytics(
          db,
          auth,
          gen,
          async (expected) => ch.control(gen, "reconcile", [], expected),
          true,
          true,
          request,
        ),
      inspect: async ({ gen }) => {
        assert.deepEqual(await active(), [gen]);
        const deals = await f.rows(
          "SELECT id, amount_minor::text AS amount FROM deals ORDER BY id",
        );

        assert.equal(
          turnover(ch, gen, f),
          String(deals.reduce((s, d) => s + BigInt(d.amount), 0n)),
        );
        console.log(
          "Читатель:",
          gen,
          "сделки и копейки:",
          deals.map((d) => `${d.id}:${d.amount}`).join(","),
        );
      },
    });

    await missingSource(f, current, "auctions", () =>
      verifyAnalytics(
        db,
        auth,
        "g0002",
        async (expected) => ch.control("g0002", "reconcile", [], expected),
        true,
        true,
        { action: "preview", id: randomUUID() },
      ),
    );
    assert.deepEqual(await active(), [current.gen]);
    console.log("TF-CHECK tests/support/replacement.cjs#replacement");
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
