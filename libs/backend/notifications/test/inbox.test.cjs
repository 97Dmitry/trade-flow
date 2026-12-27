const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { notifyParticipants } = require("@tradeflow/notifications");
const { createNotificationService } = require("../dist/composition/notifications.module");

test("FAIL-03: один запрос на группу, EXPLAIN соответствует запросу вместе с outbox", async () => {
  const plan = readFileSync(`${__dirname}/explain.sql`, "utf8");
  const normalize = (sql) =>
    sql.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")").replace(/ ,/g, ",").trim();
  const expected = normalize(plan.slice(plan.indexOf("WITH signals"), plan.indexOf(";")));
  const calls = [];
  const m = {
    query: async (sql, args) => {
      assert.equal(normalize(sql), expected);
      calls.push(args);
    },
  };
  const input = { auctionId: "lot", eventId: "event" };

  await notifyParticipants(m, { ...input, kind: "OUTBID", orgId: "org" });
  await notifyParticipants(m, { ...input, kind: "LOST" });
  assert.deepEqual(calls, [
    ["org", "event", "OUTBID", "lot"],
    [null, "event", "LOST", "lot"],
  ]);
});

function fixture(member, count) {
  const calls = [];
  const m = {
    async query(sql, args) {
      calls.push(args);
      assert.match(sql, /read_at\s*=\s*coalesce\(read_at,\s*clock_timestamp\(\)\)/);
      assert.match(
        sql,
        /WHERE\s+org_id\s*=\s*\$1\s+AND\s+recipient_user_id\s*=\s*\$2\s+AND\s+id\s*=\s*\$3\b/,
      );

      return [[], count];
    },
  };

  return {
    calls,
    service: createNotificationService({ run: (work) => work(m) }, async (manager, user, org) => {
      assert.equal(manager, m);
      calls.push([user, org]);

      return member;
    }),
  };
}

test("AUTH-01: отозванное членство исключает запись, чужое уведомление скрыто", async () => {
  const denied = fixture(false, 1);

  assert.deepEqual(await denied.service.read("org", "me", "id"), { status: "forbidden" });
  assert.deepEqual(denied.calls, [["me", "org"]]);
  const other = fixture(true, 0);

  assert.deepEqual(await other.service.read("org", "me", "foreign"), { status: "missing" });
});

test("Отметка прочтения после блокировки в том же соединении", async () => {
  const { calls, service } = fixture(true, 1);

  assert.deepEqual(await service.read("org", "me", "id"), { status: "read" });
  assert.deepEqual(calls, [
    ["me", "org"],
    ["org", "me", "id"],
  ]);
});
