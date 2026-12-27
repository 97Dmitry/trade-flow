const { test } = require("node:test");
const assert = require("node:assert/strict");
const { current, AppDataSource } = require("@tradeflow/platform");
const { AuditService, AuditQueries } = require("@tradeflow/audit");

const entry = {
  actorId: "user",
  orgId: "org",
  requestId: null,
  action: "BID",
  entityType: "auction",
  entityId: "lot",
  changes: null,
};

test("Аудит использует менеджер команды и отдаёт приоритет явному requestId", async () => {
  const calls = [];
  const m = { query: async (_, args) => calls.push(args) };
  const audit = new AuditService();

  await current.run({ requestId: "context" }, async () => {
    await audit.log(entry, m);
    await audit.log({ ...entry, requestId: "explicit", changes: { version: 3 } }, m);
  });
  assert.deepEqual(calls, [
    ["user", "org", "context", "BID", "auction", "lot", "{}"],
    ["user", "org", "explicit", "BID", "auction", "lot", '{"version":3}'],
  ]);
});

test("Ошибка аудита прерывает вызывающую команду", async () => {
  const failure = new Error("audit failed");

  await assert.rejects(
    new AuditService().log(entry, { query: async () => Promise.reject(failure) }),
    failure,
  );
});

test("Выборка ограничена компанией, периодом и действием", async () => {
  const original = AppDataSource.query;
  const from = "2026-01-01T00:00:00Z";

  AppDataSource.query = async (sql, args) => {
    assert.match(sql, /WHERE\s+org_id\s*=\s*\$1\b/);
    assert.deepEqual(args, ["org", from, null, "BID", null, null, 3]);

    return [{ id: "a", sort_at: new Date() }];
  };

  try {
    const result = await new AuditQueries().getAuditLog("org", { from, action: "BID", limit: 2 });

    assert.deepEqual(result, { items: [{ id: "a" }], nextCursor: null });
  } finally {
    AppDataSource.query = original;
  }
});
