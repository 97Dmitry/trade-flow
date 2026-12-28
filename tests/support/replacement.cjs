const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

// Только на собственном брокере теста. Случаи проходят штатные сохранение и DLQ.
async function replacement({ f, consumer, source, build, apply, corrupt, afterEffect, inspect }) {
  const stream = consumer === "analytics" ? "auctions" : "search-documents";
  const facts = await f.rows(
    `SELECT e.payload, e.partition_key, d.kafka_offset, d.kafka_partition
     FROM integration_events e JOIN event_deliveries d USING (event_id)
     WHERE e.stream = $1 AND d.destination = 'kafka' AND d.status = 'published'
     ORDER BY e.event_id LIMIT 4`,
    [stream],
  );

  assert.equal(facts.length, 4);

  const store = async (client, i, reason) => {
    const event = facts[i];

    await client.post("store", {
      reason,
      topic: `tradeflow.${stream}.v1`,
      offset: event.kafka_offset,
      partition: event.kafka_partition,
      key: Buffer.from(event.partition_key).toString("base64"),
      value: Buffer.from(JSON.stringify(event.payload)).toString("base64"),
      headers: [],
    });
  };

  const incidents = () =>
    f.rows(
      `SELECT case_id, replaced_by, sent_at, applied_at, reconciled_at
       FROM quarantine_cases WHERE group_name = $1 ORDER BY case_id`,
      [source.group],
    );
  const preview = (to) => apply(to, { action: "preview", id: randomUUID() });
  const confirm = ({ id, hash }) => ({ action: "apply", id, hash });
  const abandon = (plan) => ({ ...confirm(plan), action: "abandon" });

  await store(source.control, 0, "CONFLICT");
  const b = await build("g0006");

  await assert.rejects(apply(b), /OPEN_QUARANTINE/);
  await assert.rejects(
    apply(b, { action: "preview", id: randomUUID(), hash: "a".repeat(64) }),
    /FOREIGN_REPLACEMENT/,
  );
  const plan = await preview(b);
  const probe = { action: "preview", id: plan.id, hash: plan.hash };

  assert.deepEqual(await apply(b, probe), plan);
  await assert.rejects(apply(b, { ...probe, hash: "0".repeat(64) }), /FOREIGN_REPLACEMENT/);
  assert.equal(plan.from, source.group);
  assert.equal(plan.to, b.group);
  assert.equal(plan.cases.length, 1);
  assert.match(plan.hash, /^[a-f0-9]{64}$/);
  assert(plan.boundary.length && plan.snapshot && plan.journal);
  await inspect(source);
  await store(source.control, 1, "WRONG_CHANNEL");
  await assert.rejects(apply(b, confirm(plan)), /PLAN_CHANGED/);
  await assert.rejects(apply(b, { ...abandon(plan), id: randomUUID() }), /FOREIGN/);
  await apply(b, abandon(plan));
  const second = await preview(b);

  if (corrupt) {
    await corrupt(b);
    await assert.rejects(apply(b, confirm(second)), /MISMATCH|ANALYTICS_/);
    assert((await incidents()).every((row) => !row.replaced_by));
    await inspect(source);
  }

  await store(b.control, 2, "CONFLICT");
  await assert.rejects(apply(b, confirm(second)), /OPEN_QUARANTINE/);
  await apply(b, abandon(second));
  await inspect(source);
  assert((await incidents()).every((row) => !row.replaced_by));
  const c = await build("g0007");
  const ready = await preview(c);

  assert.equal(ready.cases.length, 2);
  await assert.rejects(apply(b, confirm(ready)), /FOREIGN/);
  await assert.rejects(apply(c, { ...confirm(ready), hash: "0".repeat(64) }), /FOREIGN/);
  const operation = confirm(ready);

  if (afterEffect) {
    await afterEffect(c, operation);
    assert((await incidents()).every((row) => !row.replaced_by));
    await assert.rejects(apply(c, abandon(ready)), /EFFECT/);
  }

  const results = await Promise.allSettled([apply(c, operation), apply(c, operation)]);

  assert(results.some((r) => r.status === "fulfilled"));
  for (const r of results)
    if (r.status === "rejected") assert.match(r.reason.message, /VERIFICATION_BUSY/);
  // Ответ COMMIT не получен: повтор с теми же параметрами.
  const committed = await apply(c, operation);

  assert.equal(committed.phase, "committed");
  await inspect(c);
  await assert.rejects(apply(source), /PROJECTION_NOT_READY/);
  const rows = await incidents();

  assert.deepEqual(
    rows.map((r) => r.case_id),
    ready.cases.map((r) => r.id),
  );
  assert(
    rows.every(
      (r) => r.replaced_by === ready.id && !r.sent_at && !r.applied_at && !r.reconciled_at,
    ),
  );
  const audit = await f.rows(
    `SELECT operator_name, committed_at, plan_hash FROM projection_replacements
     WHERE source_group = $1 AND phase = 'committed'`,
    [source.group],
  );

  assert.equal(audit.length, 1);
  assert.equal(audit[0].operator_name, "tf_operator");
  assert(audit[0].committed_at);
  assert.equal(audit[0].plan_hash, ready.hash);
  console.log(
    "Замена:",
    source.group,
    "→",
    c.group,
    committed.phase,
    "проверенная граница",
    ready.boundary.map((p) => `${p.topic}/${p.partition}:${p.offset}`).join(","),
  );

  return c;
}

async function missingSource(f, current, stream, preview) {
  const [fact] = await f.rows(
    `SELECT e.payload, e.partition_key, d.kafka_offset, d.kafka_partition
     FROM integration_events e JOIN event_deliveries d USING (event_id)
     WHERE e.stream = $1 AND d.destination = 'kafka' AND d.status = 'published'
     ORDER BY e.event_id LIMIT 1`,
    [stream],
  );

  await current.control.post("store", {
    reason: "CONFLICT",
    topic: `tradeflow.${stream}.v1`,
    offset: fact.kafka_offset,
    partition: fact.kafka_partition,
    key: Buffer.from(fact.partition_key).toString("base64"),
    value: Buffer.from(JSON.stringify({ ...fact.payload, eventId: randomUUID() })).toString(
      "base64",
    ),
    headers: [],
  });
  await assert.rejects(preview(), /UNPROVEN_SOURCE/);
  assert.deepEqual(
    await f.rows("SELECT replaced_by FROM quarantine_cases WHERE group_name = $1", [current.group]),
    [{ replaced_by: null }],
  );
}

module.exports = { replacement, missingSource };
