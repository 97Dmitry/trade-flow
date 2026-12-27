const { url, until, flush, round } = require("../../support/platform-round.cjs");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { execFileSync, fork } = require("node:child_process");
const { cli, api } = require("../../support/apps.cjs");
const { broker } = require("../../support/broker.cjs");

const { bootstrapTopics } = cli("@tradeflow/platform/cli");
const { kafkaAdmin, partitionVector, groupLag, pendingRecords } = api("@tradeflow/platform");
const group = "tf.local.notifications.live";
const redis = process.env.TF_REDIS_CONTAINER;

function control(action) {
  assert.match(redis, /^[0-9a-f]{64}$/);
  const label = execFileSync("docker", [
    "inspect",
    "-f",
    '{{index .Config.Labels "tradeflow.test"}}',
    redis,
  ]);

  assert.equal(label.toString().trim(), process.env.TF_RUN);
  execFileSync("docker", [action, redis]);
}

function delivery(b, interruption = false) {
  const auth = b.auth("notifications");
  const file = interruption
    ? "../../support/delivery-interruption.cjs"
    : "../../../apps/notifications-delivery/dist/main.js";
  const child = fork(require.resolve(file), [], {
    stdio: ["ignore", "ignore", "inherit", "ipc"],
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "test",
      REDIS_URL: process.env.REDIS_URL,
      DELIVERY_DATABASE_URL: url("notifications"),
      KAFKA_USERNAME: auth.username,
      KAFKA_PASSWORD: auth.password,
      KAFKA_BROKERS: auth.bootstrapBrokers.join(","),
    },
  });

  return { child, exited: once(child, "exit") };
}

async function crash(b, r, notice) {
  assert.equal((await r.rows("SELECT count(*) FROM notification_delivery.inbox"))[0].count, "0");
  const { child, exited } = delivery(b, true);

  try {
    const [info] = await Promise.race([
      once(child, "message", { signal: AbortSignal.timeout(35000) }),
      exited.then(() => {
        throw Error("Delivery exited before commit");
      }),
    ]);

    assert.equal(info.created, true);
    const [row] = await r.rows(`SELECT * FROM notification_delivery.inbox WHERE event_id = $1`, [
      info.id,
    ]);

    assert.equal(row.notification_id, notice.id);
    assert.equal(row.org_id, r.accounts[1].orgId);
    assert.equal(row.aggregate_version, "4");
    assert.equal(row.status, "pending");

    return info.id;
  } finally {
    child.kill("SIGKILL");
    assert.deepEqual(await exited, [null, "SIGKILL"]);
  }
}

async function recover(b, r, notice, eventId) {
  const signals = [];
  const Redis = api("ioredis");
  const sub = new Redis(process.env.REDIS_URL);
  const admin = kafkaAdmin(b.auth("notifications"));
  let paused = false,
    proc;

  try {
    sub.on("message", (_, value) => signals.push(JSON.parse(value)));
    await sub.subscribe("stream:notifications");
    control("pause");
    paused = true;
    proc = delivery(b);
    await until(
      async () =>
        (
          await r.rows(
            `
              SELECT 1
              FROM notification_delivery.inbox
              WHERE attempts > 0
                AND status = 'pending'
            `,
          )
        ).length,
      "Redis failure",
    );
    const read = `/notifications/${notice.id}/read`;

    await r.request(1, read, "PATCH");
    const original = (await r.request(1, "/notifications")).items[0].readAt;

    assert.ok(original);
    control("unpause");
    paused = false;
    await until(
      async () =>
        (await r.rows(`SELECT 1 FROM notification_delivery.inbox WHERE status = 'delivered'`))
          .length && signals.length,
      "signal after restart",
    );
    const vector = await partitionVector(admin, ["tradeflow.notifications.v1"]);

    await until(
      async () =>
        (await groupLag(admin, group, vector)).every((p) => String(p.committed ?? 0) === p.offset),
      "offset commit",
    );
    const positions = await groupLag(admin, group, vector);

    assert.equal(pendingRecords(positions), "0");
    assert.equal(pendingRecords([]), null);
    const partition = { ...positions[0], first: "0", committed: null, offset: "9007199254740993" };

    assert.equal(
      pendingRecords([partition, { ...partition, partition: 99, offset: "2" }]),
      "9007199254740995",
    );
    assert.equal(pendingRecords([{ ...partition, first: "1" }]), null);
    assert.equal(pendingRecords([{ ...partition, committed: "9007199254740994" }]), null);
    const state = await r.rows("SELECT attempts, event_id FROM notification_delivery.inbox");

    assert.equal(state.length, 1);
    assert(state[0].attempts >= 2);
    assert.equal(state[0].event_id, eventId);
    for (const signal of signals)
      assert.deepEqual(signal, {
        eventId,
        stream: "notifications",
        version: 1,
        aggregateId: r.accounts[1].actorId,
        payload: { orgId: r.accounts[1].orgId },
        occurredAt: notice.createdAt,
      });
    assert.equal((await r.request(1, "/notifications")).items[0].readAt, original);
    assert.equal((await r.request(1, "/notifications?unread=true")).items.length, 0);
    console.log(
      "NT-01 NT-02: restart, readAt, сигнал после восстановления Redis, попытки",
      state[0].attempts,
    );
  } finally {
    if (paused) control("unpause");
    sub.disconnect();
    await admin.close();

    if (proc) {
      proc.child.kill("SIGTERM");
      assert.deepEqual(await proc.exited, [0, null]);
    }
  }
}

async function rollback(r, id) {
  await r.request(2, `/notifications/${id}/read`, "PATCH", undefined, 404);
  await r.request(1, "/notifications", "GET", undefined, 404, {
    "x-organization-id": r.accounts[2].orgId,
  });
  assert.equal((await r.request(2, "/notifications")).items.length, 0);
  process.env.NOTIFICATION_TRANSPORT = "redis";
  await r.bid(1, "11000000");
  const second = (await r.request(2, "/notifications")).items;

  assert.equal(second.length, 1);
  assert.equal(second[0].kind, "OUTBID");
  const [row] = await r.rows(`
    SELECT
      (
        SELECT count(*)
        FROM integration_events
        WHERE stream = 'notifications'
      ) facts,
      (
        SELECT count(*)
        FROM outbox
        WHERE stream = 'notifications'
      ) messages,
      (
        SELECT count(*)
        FROM notifications
      ) notices,
      has_table_privilege('tf_notifications', 'public.notifications', 'SELECT') forbidden
  `);

  assert.deepEqual(row, { facts: "1", messages: "1", notices: "2", forbidden: false });
  console.log("NT-03: закрытый доступ, раздельные адресаты и возврат к Redis");
}

async function main() {
  const b = await broker(process.env.TF_RUN);

  try {
    await bootstrapTopics(b.auth("ddl"), 1);
    const r = await round();

    try {
      await r.bid(1, "10000000");
      await r.bid(2, "10500000");
      const [notice] = (await r.request(1, "/notifications")).items;

      assert.equal(notice.kind, "OUTBID");
      await flush(b);
      const id = await crash(b, r, notice);

      await recover(b, r, notice, id);
      await rollback(r, notice.id);
      for (const name of ["crash", "recover", "rollback"])
        console.log("TF-CHECK tests/integration/notifications/notifications.test.cjs#" + name);
    } finally {
      await r.close();
    }
  } finally {
    b.close();
  }
}

main().catch((error) => {
  console.error(error.stack.slice(0, 900));
  process.exitCode = 1;
});
