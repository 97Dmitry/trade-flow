const test = require("node:test");
const assert = require("node:assert/strict");
const { dispatchSignal } = require("../dist/application/dispatch-signal.js");
const { recordDelivery } = require("../dist/application/record-delivery.js");

const row = {
  event_id: "evt",
  recipient_id: "recipient",
  org_id: "org",
  recorded_at: new Date(0),
  lease_token: "old",
};

test("NT-01: повтор не создаёт второе уведомление", async () => {
  const seen = new Set();
  const inbox = {
    record: async (e) => (seen.has(e.eventId) ? false : Boolean(seen.add(e.eventId))),
  };
  const event = { eventType: "NotificationRecorded", eventId: row.event_id };

  assert.equal(await recordDelivery(inbox, event), true);
  assert.equal(await recordDelivery(inbox, event), false);
  assert.throws(() => recordDelivery(inbox, { eventType: "DealSettled" }));
});
test("NT-02: ошибка отправки и истёкшая аренда не подтверждают сигнал", async () => {
  const queue = {
    finish: async (r, sent) => {
      assert.equal(r, row);

      return !sent;
    },
  };

  assert.equal(
    await dispatchSignal(queue, row, async () => {
      throw Error("Unavailable");
    }),
    "retry",
  );
  assert.equal(
    await dispatchSignal(queue, row, async (msg) => {
      assert.deepEqual(msg.payload, { orgId: "org" });

      return 0;
    }),
    "expired",
  );
});
