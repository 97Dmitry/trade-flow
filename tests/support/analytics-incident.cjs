const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { api, cli } = require("./apps.cjs");
const { until, url } = require("./platform-round.cjs");

const { kafkaProducer, kafkaConsumer, kafkaAdmin, partitionVector, incidentDigest } =
  api("@tradeflow/platform");
const { redrive, eventsStatus } = cli("@tradeflow/platform/cli");

async function pointer(k, topic, id) {
  const dlq = kafkaConsumer(k.auth("operator"), `tf.local.operator.${randomUUID()}`);

  try {
    const stream = await dlq.consume({
      topics: [`${topic}.dlq.analytics`],
      mode: "committed",
      fallbackMode: "earliest",
      autocommit: false,
      maxWaitTime: 300,
    });
    let result;

    stream.on("data", (record) => {
      if (record.key.toString() === id) result = JSON.parse(record.value.toString());
    });

    return await until(() => result, "analytics DLQ pointer");
  } finally {
    await dlq.close(true);
  }
}

async function wrongKey(k, f, event, group, control) {
  const topic =
    event.eventType === "DealSettled" ? "tradeflow.settlements.v1" : "tradeflow.auctions.v1";
  const producer = kafkaProducer(k.auth("relay"));
  const admin = kafkaAdmin(k.auth("analytics"));
  const key = Buffer.from(randomUUID());
  const value = Buffer.from(JSON.stringify(event));
  const headers = new Map([[Buffer.from("test"), Buffer.from([0, 255, 1])]]);
  const raw = [...headers].map((pair) => pair.map((b) => b.toString("base64")));

  try {
    const {
      offsets: [ack],
    } = await producer.send({ messages: [{ topic, key, value, headers }] });
    const offset = String(ack.offset);
    const partition = ack.partition;
    const { id: topicId } = (await partitionVector(admin, [topic])).find(
      (p) => p.partition === partition,
    );
    const cases = () =>
      f.rows(
        `SELECT * FROM quarantine_cases
       WHERE group_name = $1 AND topic_id = $2 AND partition_no = $3 AND record_offset = $4`,
        [group, topicId, partition, offset],
      );

    await until(async () => (await cases())[0]?.dlq_at, "wrong key DLQ", 50000);
    const rows = await cases();

    assert.equal(rows.length, 1);
    const [q] = rows;
    const notice = await pointer(k, topic, q.case_id);

    assert.equal(q.reason, "WRONG_CHANNEL");
    assert.equal(q.event_id, event.eventId);
    assert(
      q.raw_key.equals(key) && q.raw_value.equals(value) && isDeepStrictEqual(q.raw_headers, raw),
    );
    assert.equal(q.digest, incidentDigest(key, value, raw));
    assert(
      isDeepStrictEqual(notice, {
        caseId: q.case_id,
        group,
        topicId,
        topic,
        partition,
        offset,
        reason: q.reason,
      }),
    );
    const status = await eventsStatus(url("operator"));

    assert(status.incidents.some((c) => c.case_id === q.case_id && c.reason === q.reason));

    if (control) {
      await control.post("store", {
        topic,
        partition,
        offset,
        reason: q.reason,
        key: key.toString("base64"),
        value: value.toString("base64"),
        headers: raw,
      });
      assert.equal((await cases()).length, 1);
      assert.equal((await cases())[0].case_id, q.case_id);
    }

    await assert.rejects(
      redrive(url("operator"), k.auth("operator"), q.case_id, "dry-run"),
      /REBUILD_REQUIRED/,
    );

    return q.case_id;
  } finally {
    await Promise.all([producer.close(true), admin.close()]);
  }
}

module.exports = { wrongKey, pointer };
