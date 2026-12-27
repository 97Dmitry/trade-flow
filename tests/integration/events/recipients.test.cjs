const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { fixture } = require("../../support/auction-fixture.cjs");
const { api } = require("../../support/apps.cjs");

const { PgIdempotencyStore, appendIntegration } = api("@tradeflow/platform");
const { notifyParticipants } = api("@tradeflow/notifications");

// Разные лоты и кошельки. Единственное общее изменяемое состояние — очередь одного
// пользователя с членством сразу в двух компаниях.
async function recipients(f) {
  const a = await f.account("А"),
    b = await f.account("Б"),
    c = await f.account("В"),
    d = await f.account("Г");

  await f.unit.run((m) =>
    m.query(
      `
        INSERT INTO memberships (user_id, org_id, role)
        VALUES ($1, $2, 'TRADER'), ($3, $4, 'VIEWER')
      `,
      [a.actorId, b.orgId, f.seller.actorId, a.orgId],
    ),
  );
  const start = Date.now() - 240000;

  f.clock(start);
  const first = await f.lot(),
    second = await f.lot(),
    empty = await f.lot();

  assert.equal((await f.bid(a, first)).status, 201);
  assert.equal((await f.bid(b, second)).status, 201);
  const store = f.app.get(PgIdempotencyStore);
  const save = store.saveResult;
  const staged = Promise.withResolvers(),
    release = Promise.withResolvers();
  const abort = new Error("Injected rollback after NotificationRecorded");
  let held = false;

  store.saveResult = async function (m, ...args) {
    if (!held) {
      held = true;
      const [row] = await m.query(
        `
          SELECT pg_backend_pid() pid, stream_seq
          FROM integration_events
          WHERE partition_key = $1
            AND stream = 'notifications'
        `,
        [a.actorId],
      );

      assert.equal(row.stream_seq, "1");
      staged.resolve(row.pid);
      await release.promise;
      throw abort;
    }

    return save.call(this, m, ...args);
  };

  const key = randomUUID();
  const bid = () => f.bid(c, first, "10500000", key);
  const one = bid().catch((error) => {
    staged.reject(error);

    return error;
  });
  let two;

  try {
    const pid = await staged.promise;

    two = f.bid(d, second, "10500000");
    const end = Date.now() + 3500;

    for (;;) {
      const { blocked } = await f.one(
        `
          SELECT
            EXISTS (
              SELECT FROM pg_stat_activity
              WHERE $1 = ANY (pg_blocking_pids(pid))
                AND query LIKE '%event_sequences%'
            ) blocked
        `,
        [pid],
      );
      if (blocked) break;
      assert(Date.now() < end, "Второе подключение должно ждать счётчик получателя");
      await delay(15);
    }

    assert.equal((await f.inspect(first)).leader, a.orgId);
  } finally {
    release.resolve();
    await Promise.allSettled([one, two]);
    store.saveResult = save;
  }

  assert.equal(await one, abort);
  assert.equal((await two).status, 201);
  assert.equal((await f.inspect(first)).leader, a.orgId);
  assert.equal((await bid()).status, 201);
  f.clock(Date.now());
  await f.unit.race(f.closeNext, f.closeNext);

  while (await f.closeNext()) {
    /* Остаток очереди */
  }

  const ids = [first, second, empty];
  const rows = await f.rows(
    `
      SELECT n.*, e.payload, e.partition_key, e.stream_seq, a.version
      FROM notifications n
      JOIN auctions a ON a.id = n.resource_id
      LEFT JOIN integration_events e ON e.stream = 'notifications'
        AND e.business_ref = n.id::text
      WHERE n.resource_id = ANY ($1)
      ORDER BY e.partition_key, e.stream_seq
    `,
    [ids],
  );

  assert.deepEqual(
    new Set(rows.map((r) => r.kind)),
    new Set(["SOLD", "WON", "LOST", "UNSOLD", "OUTBID"]),
  );
  assert.equal(new Set(rows.map((r) => r.payload.eventId)).size, rows.length);
  const shared = rows.filter((r) => r.recipient_user_id === a.actorId);

  assert.deepEqual(
    shared.slice(0, 2).map((r) => r.org_id),
    [b.orgId, a.orgId],
  );
  assert.deepEqual(
    shared.map((r) => r.stream_seq),
    shared.map((_, i) => String(i + 1)),
  );

  for (const row of rows) {
    assert.equal(row.partition_key, row.recipient_user_id);
    assert.equal(row.payload.auctionId, row.resource_id);
    assert.equal(row.payload.aggregateVersion, row.kind === "OUTBID" ? "4" : String(row.version));
    assert.deepEqual(row.payload.data, {
      kind: row.kind,
      notificationId: row.id,
      orgId: row.org_id,
      recipientUserId: row.recipient_user_id,
      recordedAt: row.created_at.toISOString(),
    });
  }

  const [original] = shared;
  const duplicate = {
    auctionId: original.resource_id,
    eventId: original.source_event_id,
    kind: original.kind,
    orgId: original.org_id,
    version: 4,
  };
  const counts = () =>
    f.one(
      `
        SELECT
          (
            SELECT count(*)
            FROM integration_events
            WHERE aggregate_id = ANY ($1)
          ) events,
          (
            SELECT count(*)
            FROM notifications
            WHERE resource_id = ANY ($1)
          ) inbox,
          (
            SELECT count(*)
            FROM outbox
            WHERE stream = 'notifications'
              AND aggregate_id = $2
          ) signals
      `,
      [ids, a.actorId],
    );
  const before = await counts();

  assert.equal(before.signals, "0");
  await f.unit.run((m) => notifyParticipants(m, duplicate));
  process.env.NOTIFICATION_TRANSPORT = "redis";
  await f.unit.run((m) => notifyParticipants(m, duplicate));
  assert.deepEqual(await counts(), before);
  await assert.rejects(
    f.unit.run((m) =>
      appendIntegration(m, [
        { ...original.payload, data: { ...original.payload.data, notificationId: randomUUID() } },
      ]),
    ),
    { code: "23505" },
  );
  await assert.rejects(
    f.unit.run((m) =>
      m.query("UPDATE integration_events SET payload = payload WHERE event_id = $1", [
        original.payload.eventId,
      ]),
    ),
    /immutable/,
  );
  const { deals } = await f.one(
    `
      SELECT count(*)::int deals
      FROM integration_events
      WHERE aggregate_id = ANY ($1)
        AND event_type = 'DealSettled'
    `,
    [ids],
  );

  assert.equal(deals, 2);
  await f.verify();
  console.log("EV-01: два лота, общий получатель, откат счётчика и все пять видов уведомлений");
  console.log("TF-CHECK tests/integration/events/recipients.test.cjs#recipients");
}

async function main() {
  process.env.NOTIFICATION_TRANSPORT = "kafka";
  const f = await fixture();

  try {
    await recipients(f);
  } finally {
    await f.end();
  }
}

main().catch((error) => {
  console.error(error.stack?.slice(0, 900));
  process.exitCode = 1;
});
