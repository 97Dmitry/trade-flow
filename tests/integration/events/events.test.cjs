require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { fork, execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { cli, api } = require("../../support/apps.cjs");
const { broker } = require("../../support/broker.cjs");

const { bootstrapTopics } = cli("@tradeflow/platform/cli");
const { kafkaAdmin, kafkaProducer, kafkaConsumer, KafkaRelay, TimeService, queueSelection } =
  api("@tradeflow/platform");
const { createApp } = api("./dist/main.js");
const { fixture } = require("../../support/auction-fixture.cjs");

function url(user) {
  const u = new URL(process.env.DATABASE_URL);

  u.username = `tf_${user}`;
  u.password = process.env[user.toUpperCase() + "_DB_PASSWORD"];

  return u.href;
}

async function httpTrade() {
  const { accounts, auctionId, password } = JSON.parse(
    execFileSync(process.execPath, [cli.resolve("./dist/main.js"), "demo:round"]),
  );
  const app = await createApp();

  try {
    await app.listen(0, "127.0.0.1");
    app.get(TimeService).now = async () => new Date(Date.now() - 240000);
    const base = (await app.getUrl()) + "/api/v1";

    async function post(path, body, headers = {}) {
      return fetch(base + path, {
        method: "POST",
        headers: {
          origin: process.env.ALLOWED_ORIGINS,
          "content-type": "application/json",
          ...headers,
        },
        body: JSON.stringify(body),
      });
    }

    for (const [index, action] of ["publish", "bids"].entries()) {
      const { orgId, email } = accounts[index];
      const login = await post("/auth/login", { email, password });

      assert.equal(login.status, 200);
      const response = await post(
        `/auctions/${auctionId}/${action}`,
        index ? { amountMinor: "10000000" } : { expectedVersion: 1 },
        {
          cookie: login.headers.get("set-cookie").split(";")[0],
          "x-organization-id": orgId,
          "x-csrf-token": (await login.json()).csrfToken,
          "idempotency-key": randomUUID(),
        },
      );

      assert.equal(response.status, index ? 201 : 200);
    }

    return auctionId;
  } finally {
    await app.close();
  }
}

async function brokerOutage(b) {
  b.manage("stop", "kafka");
  const id = await httpTrade();
  const f = await fixture();

  try {
    assert.equal(await f.closeNext(), true);
    assert.equal((await f.inspect(id)).settlements, 1);
    await f.verify();
    const relay = new KafkaRelay(url("relay"), b.auth("relay"));

    try {
      const report = await relay.flush(1);

      assert.equal(report.retry, 1);
      const { pending } = await f.one(
        "SELECT count(*)::int pending FROM event_deliveries WHERE status = 'pending'",
      );

      assert.equal(pending, 9);
    } finally {
      await relay.close();
    }

    b.manage("up", "-d", "--wait", "kafka");

    return { id, f };
  } catch (error) {
    await f.end();
    throw error;
  }
}

async function ackCrash(b, f) {
  const { bootstrapBrokers, username, password } = b.auth("relay");
  const child = fork(require.resolve("../../support/relay-interruption.cjs"), [], {
    env: {
      ...process.env,
      RELAY_DATABASE_URL: url("relay"),
      KAFKA_USERNAME: username,
      KAFKA_BROKERS: bootstrapBrokers.join(","),
      KAFKA_PASSWORD: password,
    },
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const exited = once(child, "exit");
  let record;

  try {
    [record] = await Promise.race([
      once(child, "message", { signal: AbortSignal.timeout(24000) }),
      exited.then(() => {
        throw Error("No ack");
      }),
    ]);
    assert.equal(
      (await f.one("SELECT status FROM event_deliveries WHERE event_id = $1", [record.id])).status,
      "leased",
    );
  } finally {
    child.kill("SIGKILL");
    assert.deepEqual(await exited, [null, "SIGKILL"]);
  }

  return record;
}

async function ordering(b, f, record) {
  const plan = (await f.rows(`EXPLAIN (COSTS OFF) ${queueSelection}`, [100]))
    .map((row) => row["QUERY PLAN"])
    .join("\n");

  assert.match(plan, /LockRows/);
  assert.match(plan, /Anti Join|SubPlan/);
  console.log(plan);
  const relays = [
    new KafkaRelay(url("relay"), b.auth("relay")),
    new KafkaRelay(url("relay"), b.auth("relay")),
  ];

  try {
    const [a, d] = relays;
    const [held] = await a.claim(1, 350);

    assert.ok(held);
    const other = await d.claim(5, 350);

    assert.ok(
      other.every((v) => v.partition_key !== held.partition_key || v.stream !== held.stream),
    );
    await delay(1400);
    const second = await d.claim(20, 5000);
    const replacement = second.find((v) => v.event_id === held.event_id);

    assert.ok(replacement);
    assert.notEqual(replacement.lease_token, held.lease_token);
    assert.equal(await a.confirm(held, { partition: 0, offset: 0n }), false);
    await Promise.all(second.map((v) => d.publish(v)));

    for (let i = 0; i < 12; i++) {
      const stats = await Promise.all(relays.map((r) => r.flush()));

      assert.equal(
        stats.reduce((n, s) => n + s.retry + s.blocked, 0),
        0,
      );
      if (stats.every((s) => s.claimed === 0)) break;
    }

    const rows = await f.rows(
      `
        SELECT e.*, d.status, d.kafka_partition, d.kafka_offset
        FROM integration_events e
        JOIN event_deliveries d USING (event_id)
        ORDER BY stream, partition_key, stream_seq
      `,
    );

    assert.equal(rows.length, 9);
    const positions = new Map();

    for (const row of rows) {
      assert.equal(row.status, "published");
      const k = `${row.stream}:${row.partition_key}`;

      assert.ok(BigInt(row.kafka_offset) > (positions.get(k) ?? -1n));
      positions.set(k, BigInt(row.kafka_offset));
    }

    const replay = rows.find((r) => r.event_id === record.id);

    assert.equal(replay.kafka_partition, record.partition);
    assert.ok(BigInt(replay.kafka_offset) > BigInt(record.offset));
    assert.equal(rows.filter((r) => r.event_type === "DealSettled").length, 1);
    await f.verify();

    return rows;
  } finally {
    await Promise.all(relays.map((r) => r.close()));
  }
}

async function brokerRights(b) {
  const search = kafkaAdmin(b.auth("search"));
  const bad = kafkaProducer(b.auth("analytics"));

  try {
    assert.throws(() => kafkaConsumer(b.auth("search"), "tf.local.analytics.g0001"));
    const topics = await search.listTopics();

    assert.ok(topics.includes("tradeflow.search-documents.v1"));
    assert.ok(!topics.includes("tradeflow.auctions.v1"));
    await assert.rejects(
      bad.send({ messages: [{ topic: "tradeflow.auctions.v1", value: Buffer.from("denied") }] }),
      /authoriz|permission/i,
    );
  } finally {
    await search.close();
    await bad.close(true);
  }
}

async function main() {
  const b = await broker(process.env.TF_RUN);

  try {
    await bootstrapTopics(b.auth("ddl"));
    assert.equal((await bootstrapTopics(b.auth("ddl"))).topics, 12);
    await brokerRights(b);
    const { f, id } = await brokerOutage(b);

    try {
      const ack = await ackCrash(b, f);
      const rows = await ordering(b, f, ack);

      console.log(
        "EV-03 EV-04 EV-05: HTTP, SIGKILL после ack, две аренды, одна сделка",
        id,
        rows.length,
      );
      for (const test of ["brokerOutage", "ackCrash", "ordering"])
        console.log("TF-CHECK tests/integration/events/events.test.cjs#" + test);
      const { quarantine, lostRange } = require("./recovery.cjs");
      await quarantine(b, f, rows, url);
      await lostRange(b, f, url);
    } finally {
      await f.end();
    }
  } finally {
    b.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
