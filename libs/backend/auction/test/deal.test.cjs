const test = require("node:test");
const assert = require("node:assert/strict");
const { AppDataSource } = require("@tradeflow/platform");
const { GetDeal } = require("../dist/application/queries/get-deal");
const { PgDealReader } = require("../dist/infrastructure/queries/pg-deal-reader");

const query = new GetDeal(new PgDealReader());

test("Только OWNER запрашивает идентификатор проводки; недоступная сделка возвращает null", async () => {
  const original = AppDataSource.query;

  try {
    for (const role of ["OWNER", "MANAGER", "TRADER", "VIEWER"]) {
      AppDataSource.query = async (sql, params) => {
        assert.match(sql, /^\s*SELECT\b/);
        assert.deepEqual(params, ["org", "lot", role === "OWNER"]);

        return [];
      };

      assert.equal(await query.execute({ id: "org", role }, "lot"), null);
    }
  } finally {
    AppDataSource.query = original;
  }
});

test("Карточка сделки сохраняет скрытую проводку, точную сумму и формат времени", async () => {
  const original = AppDataSource.query;
  const row = {
    auctionId: "lot",
    counterparty: "A",
    amountMinor: "9007199254740993",
    settledAt: new Date("2026-01-01T00:00:00Z"),
    transactionId: null,
  };

  AppDataSource.query = async () => [row];

  try {
    assert.deepEqual(await query.execute({ id: "org", role: "TRADER" }, "lot"), {
      ...row,
      settledAt: row.settledAt.toISOString(),
    });
  } finally {
    AppDataSource.query = original;
  }
});
