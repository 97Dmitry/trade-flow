const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { setTimeout: delay } = require("node:timers/promises");
const { api, cli } = require("../../support/apps.cjs");

const { kafkaProducer, kafkaAdmin, ProjectionReader, partitionVector, validateVector } =
  api("@tradeflow/platform");
const { redrive, capture, bootstrapData, waitForFence, verifyEvents, eventsStatus } =
  cli("@tradeflow/platform/cli");

async function until(read, signal) {
  for (;;) {
    signal.throwIfAborted();
    if (await read()) return;
    await delay(80, undefined, { signal });
  }
}

async function quarantine(b, f, rows, url) {
  const group = "tf.local.search.g0001";
  const current = rows.find((r) => r.stream === "search-documents" && r.stream_seq === "3");

  assert.ok(current);
  const topic = "tradeflow.search-documents.v1";
  const good = current.payload;
  const producer = kafkaProducer(b.auth("relay"));
  const inspector = kafkaAdmin(b.auth("inspector"));
  const signal = AbortSignal.timeout(45000);
  const reader = new ProjectionReader(url("search"), b.auth("search"), group, ["search-documents"]);
  const applied = new Map();
  let sends = 0;
  const send = reader.sendPointer.bind(reader);
  let allow = false;

  reader.sendPointer = async (...args) => {
    sends++;
    if (!allow) throw Error("DLQ disabled for test");

    return send(...args);
  };

  let effectRetries = 0;
  const stop = new AbortController();
  let recovery = 0;
  const run = reader.run(
    async (event, source) => {
      if (!effectRetries++) throw Error("Retry once before commit");
      if (source.recovery) recovery++;

      const prev = applied.get(event.auctionId);
      if (!prev || BigInt(prev.aggregateVersion) < BigInt(event.aggregateVersion))
        applied.set(event.auctionId, event);
    },
    AbortSignal.any([signal, stop.signal]),
  );
  const check = async (callback) =>
    Promise.race([
      until(callback, signal),
      run.then(() => {
        throw Error("Premature consumer exit");
      }),
    ]);

  try {
    await check(() => applied.get(good.auctionId)?.eventId === good.eventId);
    const message = async (event) =>
      (
        await producer.send({
          messages: [
            { topic, key: Buffer.from(good.auctionId), value: Buffer.from(JSON.stringify(event)) },
          ],
        })
      ).offsets[0];

    await message(
      rows.find((r) => r.stream === "search-documents" && r.stream_seq === "1").payload,
    );
    const broken = await message({ ...good, schemaVersion: 77 });

    await check(() => sends >= 2);
    const incident = await f.one("SELECT * FROM quarantine_cases WHERE event_id = $1", [
      good.eventId,
    ]);

    assert.equal(incident.dlq_at, null);
    assert.equal(incident.reason, "INVALID_EVENT");
    assert.equal(incident.raw_value.toString(), JSON.stringify({ ...good, schemaVersion: 77 }));
    const offsets = await inspector.listConsumerGroupOffsets({ groups: [group] });

    assert.equal(
      offsets[0].topics
        .find((t) => t.name === topic)
        .partitions.find((p) => p.partitionIndex === broken.partition).committedOffset,
      broken.offset,
    );
    assert.equal(applied.get(good.auctionId).data.visible, false);
    allow = true;
    await check(async () => !!(await f.one("SELECT dlq_at FROM quarantine_cases")).dlq_at);
    const command = (action, role = "operator") =>
      redrive(url(role), b.auth(role), incident.case_id, action);

    await assert.rejects(command("dry-run", "search"));
    await assert.rejects(command("apply"));
    const preview = await command("dry-run");

    assert.equal(preview.destination, "tradeflow.search-documents.v1.recovery.search");
    assert.equal(JSON.stringify(preview).includes(good.auctionId), false);
    assert.equal(preview.inputVersion, 77);
    assert.equal(preview.outputVersion, 1);
    await command("apply");
    await check(() => recovery === 1);
    await check(async () => !!(await f.one("SELECT applied_at FROM quarantine_cases")).applied_at);
    await assert.rejects(command("apply"));
    assert.deepEqual(applied.get(good.auctionId), good);
    assert.equal(applied.size, 1);
    await command("reconcile");
    assert.deepEqual(
      await f.one(`
        SELECT count(*)::int n, count(reconciled_at)::int done
        FROM quarantine_cases
      `),
      { n: 1, done: 1 },
    );
    assert.equal((await f.rows("SELECT action FROM quarantine_audit")).length, 3);
    console.log("EV-06: отказ DLQ, сохранение позиции, один инцидент, повтор выбранной группе");
    console.log("TF-CHECK tests/integration/events/recovery.cjs#quarantine");
  } finally {
    stop.abort();
    await Promise.allSettled([run, producer.close(true), inspector.close()]);
  }
}

async function lostRange(b, f, url) {
  const root = await mkdtemp(join(tmpdir(), "tf-retention-"));
  const ddl = kafkaAdmin(b.auth("ddl"));
  const name = "tradeflow.auctions.v1";
  const db = url("operator"),
    auth = b.auth("analytics");
  const path = join(root, "second");

  try {
    const source = await partitionVector(ddl, [name]);
    const pos = source.find((p) => BigInt(p.offset) > 0n);

    assert.ok(pos);
    const obsolete = source.map((p) => ({ ...p, offset: p.first }));

    await ddl.deleteRecords({
      topics: [{ name, partitions: [{ partition: pos.partition, offset: BigInt(pos.offset) }] }],
    });
    const after = await partitionVector(ddl, [name]);

    assert.throws(() => validateVector(obsolete, after), /RANGE_LOST/);
    assert.throws(() => validateVector(after.slice(1), after), /PARTITIONS_CHANGED/);
    assert.throws(
      () =>
        validateVector(
          after.map((p) => ({ ...p, id: "changed" })),
          after,
        ),
      /TOPIC_RECREATED/,
    );
    validateVector(after, await partitionVector(ddl, [name]));
    const { hash, manifest } = await capture(db, auth, "analytics", path);

    assert.equal(manifest.incomplete, 0);
    const facts = new Map();
    const group = await bootstrapData(
      db,
      auth,
      "analytics",
      "recovered",
      path,
      hash,
      async (part) => {
        for (const event of part.events)
          if (["BidAccepted", "DealSettled"].includes(event.eventType)) {
            assert.ok(!facts.has(event.eventId));
            facts.set(event.eventId, event);
          }
      },
    );
    const target = await waitForFence(db, auth, "analytics", group, path, hash, 10000);

    assert.deepEqual(target, manifest.start);
    assert.equal(facts.size, 2);
    const rows = await f.rows(
      `
        SELECT payload
        FROM integration_events
        WHERE event_type IN ('BidAccepted', 'DealSettled')
      `,
    );

    assert.equal(rows.length, 2);
    for (const { payload } of rows) assert.deepEqual(facts.get(payload.eventId), payload);
    await assert.rejects(
      bootstrapData(db, auth, "analytics", "recovered", path, hash, async () =>
        assert.fail("existing group overwritten"),
      ),
    );
    assert.deepEqual(await verifyEvents(db), { published: 9, pending: 0, blocked: 0 });
    const status = await eventsStatus(db, b.auth("inspector"), 1_000_000_000n);

    assert.ok(status.lag[group].every((p) => p.lag === "0"));
    assert.equal(status.cases.open, "0");
    assert.equal(status.queue.pending, "0");
    assert.ok(BigInt(status.diskEstimateSeconds) > 0n);
    console.log(
      "EV-09: утрата диапазона, новый экспорт, проверены исходные ID ставки и сделки, вектор и lag",
    );
    console.log("TF-CHECK tests/integration/events/recovery.cjs#lostRange");
  } finally {
    await ddl.close();
    await rm(root, { recursive: true, force: true });
  }
}

module.exports = { quarantine, lostRange };
