require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { mkdtemp, rm } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { cli, api } = require("../../support/apps.cjs");
const { clickhouse, binary } = require("../../support/clickhouse.cjs");
const { broker } = require("../../support/broker.cjs");
const { round, url, flush, until } = require("../../support/platform-round.cjs");
const { whenPending } = require("../../support/pending-delivery.cjs");

const {
  bootstrapTopics,
  capture,
  bootstrapData,
  waitForFence,
  verifyAnalytics,
  projectionTopics,
  redrive,
} = cli("@tradeflow/platform/cli");
const {
  kafkaAdmin,
  kafkaProducer,
  partitionVector,
  groupLag,
  projectionControl,
  ProjectionClient,
} = api("@tradeflow/platform");
const { replacement, missingSource } = require("../../support/replacement.cjs");
const { wrongKey, pointer } = require("../../support/analytics-incident.cjs");
const { duplicateSale, sellerHistory } = require("../../support/analytics-sales.cjs");
const { legacyProgress } = require("../../support/legacy-progress.cjs");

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

function runOperator(ch, db, auth, args, { slice, fixture } = {}) {
  const at = args.indexOf("analytics-verify");
  const generation = args[args.indexOf("--generation") + 1];

  assert(at > 0);
  if (args.includes("--activate")) assert(args.includes("--live"));

  return spawnSync(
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
        TF_SLICE: slice ? "1" : "0",
        OPERATOR_DATABASE_URL: db,
        KAFKA_USERNAME: "analytics",
        KAFKA_BROKERS: auth.bootstrapBrokers.join(","),
        KAFKA_PASSWORD: auth.password,
        ...ch.credentials(fixture ?? generation, "reader"),
      },
      encoding: "utf8",
      timeout: 30000,
    },
  );
}

async function operatorMismatch(ch, db, auth, active, generation, expected) {
  const { analytics } = await import("../../../scripts/analytics.mjs");
  const onlySlice = generation === "g0002";
  const stack = {
    analytics: { known: ["g0001", "g0002"], active: "g0001" },
    compose(args) {
      // Для повреждённых копий меняется лишь база Go. Группа и её
      // проверяемые позиции принадлежат исходному импорту g0002.
      const result = runOperator(ch, db, auth, args, { slice: onlySlice, fixture: generation });

      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      const [line, code, end] = result.stderr.split("\n");

      if (expected === "ANALYTICS_UNPROVEN_SOURCE") {
        assert.equal(line, "Command failed: ANALYTICS_UNPROVEN_SOURCE");
        assert.equal(code, "");
        assert.equal(end, undefined);
        throw Error("CHECK_REFUSED");
      }

      if (/^Command failed: [A-Z_]+$/.test(line)) assert.fail(line);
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
        (result) => (result.proof.version = 1),
        (result) => result.proof.deliveries.pop(),
        (result) => delete result.proof.recovered,
        (result) => (result.proof.deliveries[0].offset = 9007199254740992),
        (result) => (result.proof.deliveries[0].caseId = randomUUID()),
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

// Обе зарегистрированные группы читают одну запись. Только адресат вправе
// записать исправление и подтвердить применение своего случая.
async function registeredRedrive({ ch, k, f, db, auth, active, fence, verify, select, client }) {
  const producer = kafkaProducer(k.auth("relay"));
  const replay = kafkaProducer(k.auth("operator"));
  const events = await auctionEvents(f);
  const deal = events.find((e) => e.eventType === "DealSettled");
  const ids = new Map();

  async function deliver(event, schemaVersion) {
    const topic = event === deal ? "tradeflow.settlements.v1" : "tradeflow.auctions.v1";
    const key = Buffer.from(event.auctionId);
    const value = Buffer.from(JSON.stringify({ ...event, schemaVersion }));

    const {
      offsets: [ack],
    } = await producer.send({ messages: [{ topic, key, value }] });
    const cases = () =>
      f.rows(
        `SELECT case_id, group_name, reason, dlq_at, sent_at, applied_at, reconciled_at
           FROM quarantine_cases
           WHERE event_id = $1 AND topic = $2 AND partition_no = $3 AND record_offset = $4
           ORDER BY group_name`,
        [event.eventId, topic, ack.partition, String(ack.offset)],
      );

    await until(async () => (await cases()).filter((r) => r.dlq_at).length === 2, "registered DLQ");
    const rows = await cases();

    assert.equal(rows.length, 2);
    assert.equal((await pointer(k, topic, rows[0].case_id)).reason, "UNSUPPORTED_VERSION");

    for (const [i, q] of rows.entries()) {
      const group = `tf.local.analytics.g000${i + 1}`;
      const run = (action) => redrive(db, k.auth("operator"), q.case_id, action);

      assert.equal(q.group_name, group);
      assert.equal(q.reason, "UNSUPPORTED_VERSION");
      assert.equal((await run("dry-run")).group, group);
      const plan = await run("apply");

      await until(async () => (await cases())[i].applied_at, "ClickHouse redrive");
      await assert.rejects(fence(`g000${i + 1}`), /OPEN_QUARANTINE/);
      await assert.rejects(verify("g0002", true), /OPEN_QUARANTINE/);
      assert.deepEqual(await active(), ["g0001"]);
      if (!i) assert.equal((await cases())[1].applied_at, null);
      await run("reconcile");
      const closed = (await cases())[i];

      assert(closed.sent_at && closed.applied_at && closed.reconciled_at);
      const audit = await f.rows(
        `SELECT action, plan_hash FROM quarantine_audit
           WHERE case_id = $1 AND operator_name = 'tf_operator' ORDER BY at`,
        [q.case_id],
      );

      assert.deepEqual(
        audit.map((a) => a.action),
        ["dry-run", "apply", "reconcile"],
      );
      assert(audit.every((a) => a.plan_hash === plan.planHash));

      if (event === deal && !ids.has(group)) {
        ids.set(group, q.case_id);
        const copy = Buffer.from(JSON.stringify({ caseId: q.case_id, group, event }));

        await replay.send({ messages: [{ topic: plan.destination, key, value: copy }] });
      }
    }
  }

  try {
    await deliver(deal, 88);
    await deliver(
      events.find((e) => e.eventType === "BidAccepted"),
      88,
    );
    await Promise.all([fence("g0001"), fence("g0002")]);
    const { analytics } = await import("../../../scripts/analytics.mjs");
    let checked;
    const stack = {
      analytics: { known: ["g0001", "g0002"], active: "g0001" },
      save() {
        select(this.analytics.active);
      },
      compose(args) {
        if (args[0] === "up") return;

        const result = runOperator(ch, db, auth, args);

        assert.equal(result.status, 0, result.stderr.match(/Command failed: [A-Z_]+/)?.[0]);
        checked = JSON.parse(result.stdout);
        assert.equal(checked.deals, 1);
      },
    };

    analytics(stack, "verify", "g0001");
    await historicalDelivery({ ch, db, auth, active, client, ids, deal });

    // Теперь для той же сделки есть два закрытых случая. Выбрать один
    // для строки без ID нельзя, даже если рядом есть строка с явным ID.
    await deliver(deal, 89);
    await Promise.all([fence("g0001"), fence("g0002")]);

    for (const mode of ["ambiguous", "collision"]) {
      await assert.rejects(
        verifyAnalytics(
          db,
          auth,
          "g0002",
          async (expected) => {
            const result = ch.control("g0002", "reconcile", [], expected);
            const rows = result.proof.deliveries.filter((d) => d.eventId === deal.eventId);

            const cases = new Set(rows.map((d) => d.caseId));

            assert.equal(cases.size, 2);
            assert(!cases.has(""));
            const other = rows.find((d) => d.caseId !== rows[0].caseId);

            result.proof.deliveries.push({
              ...rows[0],
              caseId: mode === "ambiguous" ? "" : other.caseId,
            });
            result.proof.recovered++;

            return result;
          },
          true,
          true,
        ),
        /ANALYTICS_UNPROVEN_SOURCE/,
      );
      assert.deepEqual(await active(), ["g0001"]);
    }

    analytics(stack, "verify", "g0001");

    for (const gen of ["g0001", "g0002"]) {
      const state = ch.control(gen, "inspect");

      assert.equal(state.deals.length, 1);
      assert.equal(state.deals[0].id, deal.data.dealId);
      assert.equal(state.deals[0].amountMinor, "11000000");
    }

    return {
      deal,
      move(gen) {
        analytics(stack, gen === "g0002" ? "switch" : "rollback", gen);
        assert.equal(stack.analytics.active, gen);

        return checked;
      },
    };
  } finally {
    await Promise.all([producer.close(true), replay.close(true)]);
  }
}

async function historicalDelivery({ ch, db, auth, active, client, ids, deal }) {
  const topic = "tradeflow.settlements.v1.recovery.analytics";
  const own = ids.get("tf.local.analytics.g0002");
  const foreign = ids.get("tf.local.analytics.g0001");
  const authorize = (caseId, event) => client.post("authorize", { caseId, event, topic });

  await authorize(own, deal);
  await assert.rejects(authorize(foreign, deal), /Projection control unavailable/);
  const changed = structuredClone(deal);

  changed.data.amountMinor = "11000001";
  await assert.rejects(authorize(own, changed), /Projection control unavailable/);
  await authorize(own, deal);

  function fixture(action) {
    const run = spawnSync(binary("summary-test"), ["-test.run=^TestHistoricalDelivery$"], {
      env: {
        ...ch.credentials("g0130", "ddl"),
        TF_RUN: process.env.TF_RUN,
        TF_DELIVERY_TEST: action,
      },
      encoding: "utf8",
      timeout: 30000,
    });

    assert.equal(run.status, 0, run.stdout?.match(/upgrade_test.go:\d+:[^\n]*/)?.[0] ?? action);
  }

  const check = (mode, activate = false) =>
    verifyAnalytics(
      db,
      auth,
      "g0002",
      async (expected) => {
        const result = ch.control("g0130", "reconcile", [], expected);

        const rows = result.proof.deliveries;

        assert(rows.length >= 3);
        if (mode === "legacy") assert(rows.every((d) => d.caseId === ""));

        if (mode === "replay" || mode === "reverse") {
          const copy = rows.find((d) => d.caseId === own);

          assert(copy);
          assert(
            rows.some(
              (d) =>
                d.caseId === "" &&
                d.eventId === copy.eventId &&
                d.topic === copy.topic &&
                d.partition === copy.partition &&
                d.offset === copy.offset,
            ),
          );
          if (mode === "reverse") rows.reverse();
        }

        return result;
      },
      activate,
      activate,
    );

  fixture("upgrade");
  const { migrateKnown } = await import("../../../scripts/analytics.mjs");
  const calls = [];

  migrateKnown({
    analytics: { known: ["g0002", "g0130"], pending: { from: "g0002", to: "g0130" } },
    compose(args) {
      if (args.at(-1) === "clickhouse") return calls.push("clickhouse");
      assert.equal(args.at(-1), "analytics-migrate");
      const gen = args.at(-2).split("=")[1];

      calls.push(gen);
      ch.control(gen, "migrate");
    },
  });
  assert.deepEqual(calls, ["clickhouse", "g0002", "g0130"]);
  assert.equal((await check("legacy")).deals, 1);
  fixture("replay");
  assert.equal((await check("replay")).deals, 1);
  assert.equal((await check("reverse")).deals, 1);
  fixture("foreign");
  await assert.rejects(check("foreign", true), /ANALYTICS_UNPROVEN_SOURCE/);
  assert.deepEqual(await active(), ["g0001"]);
  fixture("source");
  await operatorMismatch(ch, db, auth, active, "g0130", "ANALYTICS_UNPROVEN_SOURCE");
  console.log("TF-CHECK tests/integration/analytics/recovery.test.cjs#historicalDelivery");
}

async function upgradeAnalytics(legacy, ch, db, auth, select, report) {
  const run = (gen, request) =>
    verifyAnalytics(
      db,
      auth,
      gen,
      async (expected) => ch.control(gen, "reconcile", [], expected),
      true,
      true,
      request,
    );
  const plan = await legacy.plan("g0001", run);
  const { analytics } = await import("../../../scripts/analytics.mjs");
  const request = { action: "apply", to: "g0001", id: plan.id, hash: plan.hash };
  let saved = { known: [legacy.gen, request.to], active: legacy.gen };

  function apply(interrupt) {
    return analytics(
      {
        analytics: structuredClone(saved),
        save() {
          saved = structuredClone(this.analytics);
        },
        compose(args) {
          if (args[0] === "up") return;

          const result = runOperator(ch, db, auth, args);

          assert.equal(result.status, 0, result.stderr.match(/Command failed: [A-Z_]+/)?.[0]);
          if (interrupt && args.includes("apply")) throw Error("ACK_LOST");

          return result.stdout;
        },
      },
      "replace",
      request,
    );
  }

  assert.throws(() => apply(true), /ACK_LOST/);
  assert.equal(saved.active, null);
  assert.equal(saved.pending.id, plan.id);
  await legacy.check(plan);
  apply(false);
  assert.equal(saved.active, request.to);
  assert.equal(saved.pending, undefined);
  await legacy.check(plan);
  await assert.rejects(run(legacy.gen), /PROJECTION_NOT_READY/);
  await assert.rejects(
    run("g0002", { action: "preview", id: randomUUID() }),
    /PROJECTION_NOT_READY/,
  );
  select("g0001");
  assert.equal((await report()).meta.generation, "g0001");
  console.log("TF-CHECK tests/integration/analytics/recovery.test.cjs#upgradeAnalytics");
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
    const f = await round({ start: Date.parse("2025-01-31T23:59:59.999Z") - 143000 });

    resources.push(() => f.close());
    const legacy = await legacyProgress(f, k, "analytics", (gen, event) => {
      ch.control(gen, "migrate");
      ch.control(gen, "import", [], { events: [event], baseline: [] });
    });

    await flush(k);
    await build("g0001");
    const report = () =>
      f.request(
        1,
        "/analytics/summary?" +
          new URLSearchParams({
            from: new Date(f.start).toISOString(),
            to: new Date(f.start + 200000).toISOString(),
          }),
      );

    await upgradeAnalytics(legacy, ch, db, auth, select, report);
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
    await assert.rejects(
      verifyAnalytics(db, auth, "g0002", () => assert.fail("unexpected check"), true, true, {
        action: "preview",
        id: randomUUID(),
      }),
      /NO_REBUILD_REQUIRED/,
    );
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

    const { deal, move } = await registeredRedrive({
      ch,
      k,
      f,
      db,
      auth,
      active,
      fence,
      verify,
      select,
      client: new ProjectionClient(gateway.address, secret, "analytics", infos.get("g0002").group),
    });

    await dimensions(ch, f, db, auth, active);

    for (const gen of ["g0002", "g0001"]) {
      const checked = move(gen);

      assert.deepEqual([checked.bids, checked.deals, checked.lots], [3, 1, 1]);
      assert.ok(checked.reports >= 3);
      assert.equal(checked.controls, 3);
      assert.deepEqual(await active(), [gen]);
      const r = await report();

      assert.equal(r.meta.generation, gen);
      assert.equal(r.data.purchases.count, 1);
      assert.equal(r.data.participatedSoldLots, 1);
      assert.equal(ch.control(gen, "inspect").deals[0].id, deal.data.dealId);
      assert.equal(r.data.purchases.sumMinor, "11000000");
      assert.equal(r.data.winRatePercent, 100);
      assert.equal(ch.control(gen, "inspect").bids.length, 3);
    }

    console.log("TF-CHECK tests/integration/analytics/recovery.test.cjs#registeredRedrive");
    assert.equal(
      (await f.rows("SELECT count(*)::int n FROM projection_runs WHERE state = 'retained'"))[0].n,
      1,
    );
    console.log(
      "AN-06: 2 live groups, overlapping bid, 3 bids, 1 deal, verified switch and rollback",
    );
    await liveAnalytics({ ch, k, f, db, auth, active, fence, verify });
    // Тот же реальный повтор recovery в g0001. Отдельный дефект истории
    // нельзя скрыть ни повтором, ни дедупликацией корректной первой сделки.
    select("g0001");
    const { damaged } = sellerHistory(f, await auctionEvents(f));

    ch.control("g0001", "import", [], { events: damaged });
    const { data, meta } = await report();

    assert.deepEqual([data.wonLots, data.participatedSoldLots], [1, 2]);
    assert.deepEqual([data.winRateStatus, data.winRatePercent], ["incomplete", null]);
    assert.deepEqual(data.purchases, { count: 1, sumMinor: "11000000" });
    assert.deepEqual(data.sales, data.purchases);
    assert(meta.gaps.includes("INCOMPLETE_HISTORY"));
    const info = (gen) => ({
      gen,
      group: infos.get(gen).group,
      control: new ProjectionClient(gateway.address, secret, "analytics", infos.get(gen).group),
    });

    const current = await replacement({
      f,
      consumer: "analytics",
      source: info("g0001"),
      deliver: (event) => wrongKey(k, f, event, live, info("g0001").control),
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
        select(gen);
        const summary = await report();

        assert.equal(summary.meta.generation, gen);
        assert.deepEqual(summary.data.purchases, { count: 1, sumMinor: "11000000" });
        const damagedReader = gen === "g0001";

        assert.deepEqual(
          [
            summary.data.wonLots,
            summary.data.participatedSoldLots,
            summary.data.winRateStatus,
            summary.data.winRatePercent,
          ],
          damagedReader ? [1, 2, "incomplete", null] : [1, 1, "confirmed", 100],
        );
        assert.deepEqual(
          summary.data.sales,
          damagedReader ? data.sales : { count: 0, sumMinor: "0" },
        );
        const deals = await f.rows(
          "SELECT id, amount_minor::text AS amount FROM deals ORDER BY id",
        );
        // Лишняя продажа есть только в повреждённой A и относится к продавцу Y.
        const ids = deals.map((d) => d.id);
        if (damagedReader) ids.push(damaged.find((e) => e.eventType === "DealSettled").data.dealId);

        assert.equal(
          turnover(ch, gen, f),
          String(deals.reduce((s, d) => s + BigInt(d.amount), 0n)),
        );
        assert.deepEqual(
          ch
            .control(gen, "inspect")
            .deals.map((d) => d.id)
            .sort(),
          ids.sort(),
        );
        console.log("Читатель:", gen, "участие и суммы проверены, сделок:", ids.length);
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
