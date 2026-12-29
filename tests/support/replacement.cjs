const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

// Только на собственном брокере теста. Случаи проходят штатные сохранение и DLQ.
async function replacement({
  f,
  consumer,
  source,
  build,
  apply,
  corrupt,
  afterEffect,
  inspect,
  deliver,
}) {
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
      key: Buffer.from(reason === "CONFLICT" ? event.partition_key : randomUUID()).toString(
        "base64",
      ),
      value: Buffer.from(JSON.stringify(event.payload)).toString("base64"),
      headers: [],
    });
  };

  const incidents = () =>
    f.rows(
      `SELECT case_id, replaced_by, sent_at, applied_at, reconciled_at
       FROM quarantine_cases WHERE group_name = $1 AND reconciled_at IS NULL ORDER BY case_id`,
      [source.group],
    );
  const preview = (to) => apply(to, { action: "preview", id: randomUUID() });
  const confirm = ({ id, hash }) => ({ action: "apply", id, hash });
  const abandon = (plan) => ({ ...confirm(plan), action: "abandon" });

  const actual = deliver
    ? await deliver(facts[0].payload)
    : await store(source.control, 0, "CONFLICT");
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

  if (deliver) {
    assert.equal(plan.cases[0].id, actual);
    assert.equal(plan.cases[0].reason, "WRONG_CHANNEL");
  }

  assert.match(plan.hash, /^[a-f0-9]{64}$/);
  assert(plan.boundary.length && plan.snapshot && plan.journal);
  await inspect(source);
  const addIncident = () => store(source.control, 1, deliver ? "INVALID_EVENT" : "WRONG_CHANNEL");

  if (!afterEffect) {
    await addIncident();
    await assert.rejects(apply(b, confirm(plan)), /PLAN_CHANGED/);
  } else {
    const revise = { ...confirm(plan), action: "revise" };

    await assert.rejects(
      b.verify(true, undefined, true, revise, false, { id: plan.id, from: source.gen }),
      /NO_SWITCH_EFFECT/,
    );
  }

  await assert.rejects(apply(b, { ...abandon(plan), id: randomUUID() }), /FOREIGN/);
  await apply(b, abandon(plan));
  const second = await preview(b);

  if (deliver) {
    const old = second.cases.find((c) => c.id !== actual);

    assert.equal(old.recordedReason, "INVALID_EVENT");
    assert.equal(old.reason, "WRONG_CHANNEL");
  }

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
  let ready = await preview(c);

  assert.equal(ready.cases.length, afterEffect ? 1 : 2);
  await assert.rejects(apply(b, confirm(ready)), /FOREIGN/);
  await assert.rejects(apply(c, { ...confirm(ready), hash: "0".repeat(64) }), /FOREIGN/);

  if (afterEffect) {
    ready = await afterEffect(c, ready, addIncident, incidents);
    assert.equal(ready.cases.length, 2);
  }

  const operation = confirm(ready);
  const results = await Promise.allSettled([apply(c, operation), apply(c, operation)]);

  for (const r of results)
    if (r.status === "rejected")
      assert.match(
        r.reason.message,
        /VERIFICATION_BUSY/,
        `${r.reason.code ?? ""} ${r.reason.message}`,
      );
  assert(results.some((r) => r.status === "fulfilled"));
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
    `SELECT operator_name, committed_at, coalesce(committed_hash, plan_hash) AS plan_hash FROM projection_replacements
     WHERE source_group = $1 AND phase = 'committed'`,
    [source.group],
  );

  assert.equal(audit.length, 1);
  assert.equal(audit[0].operator_name, "tf_operator");
  assert(audit[0].committed_at);
  assert.equal(audit[0].plan_hash, ready.hash);
  if (deliver)
    assert.equal(
      (
        await f.rows(
          "SELECT reason FROM quarantine_cases WHERE replaced_by = $1 AND reason = 'WRONG_CHANNEL'",
          [ready.id],
        )
      ).length,
      2,
    );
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
    reason: stream === "auctions" ? "INVALID_EVENT" : "CONFLICT",
    topic: `tradeflow.${stream}.v1`,
    offset: fact.kafka_offset,
    partition: fact.kafka_partition,
    key: Buffer.from(stream === "auctions" ? randomUUID() : fact.partition_key).toString("base64"),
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
