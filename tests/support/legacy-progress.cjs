require("./database.cjs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const { api, cli } = require("./apps.cjs");
const { until, url } = require("./platform-round.cjs");

const { kafkaAdmin, kafkaConsumer, kafkaProducer, groupLag, partitionVector, validateProgress } =
  api("@tradeflow/platform");
const { eventsStatus, projectionTopics, startGeneration, verifyAnalytics, verifySearch } =
  cli("@tradeflow/platform/cli");

// Схема 0017: один опубликованный факт доставлен повторно. Эффект применён
// до commit, последняя полная сверка A отстаёт на десять записей.
async function legacyProgress(f, k, consumer, apply) {
  const gen = "g0090";
  const group = `tf.local.${consumer}.${gen}`;
  const auth = k.auth(consumer);
  const admin = kafkaAdmin(auth);
  const producer = kafkaProducer(k.auth("relay"));
  const reader = kafkaConsumer(auth, group);
  const topics = projectionTopics(consumer);
  const topic = topics[0];
  const vector = () => partitionVector(admin, topics);
  const lag = async (name) => groupLag(admin, name, await vector());
  const stream = consumer === "analytics" ? "auctions" : "search-documents";
  const [{ payload: event }] = await f.rows(
    "SELECT payload FROM integration_events WHERE stream = $1 AND aggregate_id = $2",
    [stream, f.auctionId],
  );
  const key = Buffer.from(event.auctionId);
  const value = Buffer.from(JSON.stringify(event));
  const hash = createHash("sha256").update(value).digest("hex");
  const [version] = await f.rows("SELECT max(name) AS schema FROM schema_migrations");

  assert.match(version.schema, /^0017_/);

  try {
    const start = await vector();

    assert(start.every((p) => p.first === "0" && p.offset === "0"));
    await startGeneration(admin, group, start);
    const records = await reader.consume({
      topics,
      mode: "committed",
      fallbackMode: "earliest",
      autocommit: false,
      keepPositionsOnRebalance: false,
      highWaterMark: 32,
      maxWaitTime: 300,
    });
    const received = [];

    records.on("data", (record) => received.push(record));
    let failure;

    records.on("error", (error) => {
      failure = error;
    });

    async function consume(count) {
      const previous = received.length;

      await producer.send({
        messages: Array.from({ length: count }, () => ({ topic, key, value })),
      });
      await until(() => {
        if (failure) throw Error("LEGACY_FETCH_FAILED");

        return received.length === previous + count;
      }, "legacy consumption");
      assert(
        received.every(
          (r, i) =>
            r.topic === topic &&
            r.partition === received[0].partition &&
            r.offset === BigInt(i) &&
            r.value.equals(value) &&
            r.key.equals(key),
        ),
      );
      await apply(gen, event);
      await received.at(-1).commit();
      const p = (await lag(group)).find((p) => p.offset !== "0");

      assert.deepEqual(
        [p.first, p.offset, p.committed],
        ["0", String(received.length), String(received.length)],
      );

      return vector();
    }

    const checked = await consume(90);
    const register = (name, state, end) =>
      f.rows(
        `INSERT INTO projection_runs (consumer, generation, group_name, state, start_vector,
        end_vector, manifest_hash, verified_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())`,
        [
          consumer,
          name,
          `tf.local.${consumer}.${name}`,
          state,
          JSON.stringify(start),
          JSON.stringify(end),
          hash,
        ],
      );

    await register(gen, "active", checked);
    const complete = await consume(10);
    const control = `tf.local.${consumer}.g0091`;

    await startGeneration(admin, control, complete);
    await register("g0091", "verified", complete);
    const migrate = () =>
      execFileSync(process.execPath, [cli.resolve("./dist/main.js"), "db:migrate"], {
        stdio: "inherit",
      });

    migrate();
    migrate();
    const point = complete.find((p) => p.offset === "100");
    const progress = () =>
      f.rows(
        `SELECT group_name, applied_until::text AS applied FROM projection_progress
       WHERE topic = $1 AND topic_id = $2 AND partition_no = $3 ORDER BY group_name`,
        [topic, point.id, point.partition],
      );

    assert.deepEqual(await progress(), [
      { group_name: group, applied: "90" },
      { group_name: control, applied: "100" },
    ]);
    const status = await eventsStatus(url("operator"), k.auth("inspector"));
    const proof = (name) => status.lag[name].map((p) => ({ ...p, offset: p.applied }));

    assert.deepEqual(
      validateProgress(complete, await lag(control), complete, proof(control)),
      complete,
    );
    const original = await lag(group);

    assert.throws(
      () => validateProgress(checked, original, complete, proof(group)),
      /UNPROVEN_PROGRESS/,
    );
    assert.equal(status.lag[group].find((p) => p.committed === "100").applied, "90");
    const active = async () =>
      (
        await f.rows(
          "SELECT group_name FROM projection_runs WHERE consumer = $1 AND state = 'active'",
          [consumer],
        )
      ).map((r) => r.group_name);

    return {
      gen,
      group,
      event,
      point,
      async plan(target, run, read) {
        await assert.rejects(run(target), /UNPROVEN_PROGRESS/);
        const old = { action: "preview", id: randomUUID() };
        const never = () => assert.fail("stale snapshot accepted");

        await assert.rejects(
          consumer === "search"
            ? verifySearch(
                url("operator"),
                auth,
                "g0091",
                never,
                { id: old.id, from: gen, read, move: never },
                never,
                old,
              )
            : verifyAnalytics(url("operator"), auth, "g0091", never, true, true, old),
          /FRESH_SNAPSHOT_REQUIRED/,
        );
        assert.deepEqual(await active(), [group]);
        assert.deepEqual(await f.rows("SELECT phase FROM projection_replacements"), []);
        const id = randomUUID();
        const plan = await run(target, { action: "preview", id });

        assert.equal(plan.from, group);
        assert.equal(plan.to, `tf.local.${consumer}.${target}`);
        assert.deepEqual(plan.lost, []);
        assert.deepEqual(plan.cases, []);
        assert.equal(plan.progress.length, 1);
        const [gap] = plan.progress;

        assert.deepEqual(gap, {
          topic,
          id: point.id,
          partition: point.partition,
          generation: gen,
          applied: "90",
          committed: "100",
          first: "0",
          end: gap.end,
        });
        assert.ok(BigInt(gap.end) >= 100n);
        assert.match(plan.snapshot, /^[0-9a-f]{64}$/);
        assert.notEqual(plan.snapshot, hash);
        assert.equal(
          plan.start.find((p) => p.topic === topic && p.partition === point.partition).offset,
          gap.end,
        );
        await assert.rejects(
          run(target, { action: "apply", id, hash: "a".repeat(64) }),
          /FOREIGN_REPLACEMENT/,
        );
        assert.deepEqual(await active(), [group]);

        return plan;
      },
      async check(plan) {
        const verify = kafkaAdmin(auth);

        try {
          const positions = await groupLag(verify, group, await partitionVector(verify, topics));

          assert.equal(
            positions.find((p) => p.topic === topic && p.partition === point.partition).committed,
            "100",
          );
        } finally {
          await verify.close();
        }

        assert.equal((await progress()).find((r) => r.group_name === group).applied, "90");
        assert.deepEqual(await active(), [plan.to]);
        const rows = await f.rows(
          `SELECT r.phase, r.committed_hash, r.plan -> 'progress' AS progress, a.state
           FROM projection_replacements r JOIN projection_runs a ON r.source_group = a.group_name
           WHERE r.operation_id = $1`,
          [plan.id],
        );

        assert.deepEqual(rows, [
          {
            phase: "committed",
            committed_hash: plan.hash,
            progress: plan.progress,
            state: "failed",
          },
        ]);
      },
    };
  } finally {
    await Promise.allSettled([reader.close(true), producer.close(true), admin.close()]);
  }
}

module.exports = { legacyProgress };
