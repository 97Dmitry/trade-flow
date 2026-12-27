const test = require("node:test");
const assert = require("node:assert/strict");
const { AppDataSource } = require("@tradeflow/platform");
const { WorkspaceQueries, ReportQueries } = require("@tradeflow/reporting");
const { PgWorkspaceReader } = require("../dist/infrastructure/pg-workspace-reader");
const { PgSummaryReader } = require("../dist/infrastructure/pg-summary-reader");

const workspace = new WorkspaceQueries(new PgWorkspaceReader());
const reports = new ReportQueries(new PgSummaryReader());
const owner = { id: "org", role: "OWNER" };
const date = new Date("2026-01-01T00:00:00Z");
const amountMinor = "9007199254740993";

async function withRows(rows, check) {
  const original = AppDataSource.query;
  const params = [];

  AppDataSource.query = async (sql, values) => {
    assert.match(sql, /^\s*(SELECT|WITH)\b/);
    params.push(values);

    return rows;
  };

  try {
    await check(params);
  } finally {
    AppDataSource.query = original;
  }
}

test("Черновики доступны только OWNER и MANAGER", async () => {
  await withRows([], async (params) => {
    for (const role of ["OWNER", "MANAGER", "TRADER", "VIEWER"]) {
      const org = { id: "org", role };

      await workspace.selling(org, { phase: "DRAFT" });
      const drafts = role === "OWNER" || role === "MANAGER";

      assert.deepEqual(params.shift().slice(0, 5), ["org", false, drafts, "DRAFT", null]);
    }
  });
});

test("Курсор участий связан с организацией, фильтрами и видом списка", async () => {
  const id = "bc65d13b-e069-471d-899d-f8e59d1c2ef4";
  const row = { id, amountMinor, endsAt: date, sort_at: date };

  await withRows([row, { ...row, endsAt: null }], async (params) => {
    const filters = { limit: 1, participation: "WON" };
    const { items, nextCursor } = await workspace.buying(owner, filters);

    assert.deepEqual(items, [{ id, amountMinor, endsAt: date.toISOString() }]);
    assert.ok(nextCursor);
    assert.deepEqual(params.shift(), ["org", true, true, null, "WON", null, null, 2]);
    const next = { ...filters, cursor: nextCursor };

    await workspace.buying(owner, next);
    assert.deepEqual(params.shift().slice(5), [date.toISOString(), id, 2]);
    await assert.rejects(workspace.buying({ ...owner, id: "other" }, next));
    await assert.rejects(workspace.buying(owner, { ...next, participation: "LOST" }));
    await assert.rejects(workspace.selling(owner, next));
    assert.equal(params.length, 0);
  });
});

test("REP-01: границы периода, отсутствие процента побед и точность суммы", async () => {
  const totals = { count: 1, sumMinor: amountMinor };
  const row = {
    sales: totals,
    purchases: { count: 0, sumMinor: "0" },
    winRatePercent: null,
    activeHoldsMinor: "0",
  };

  await withRows([row], async (params) => {
    const to = date.toISOString();

    assert.deepEqual(await reports.summary("org", { to }), {
      orgId: "org",
      period: { from: null, to },
      ...row,
    });
    await assert.rejects(reports.summary("org", { from: to, to }));
    await assert.rejects(reports.summary("org", { from: "2026-01-01" }));
    assert.deepEqual(params, [["org", null, to]]);
  });
});
