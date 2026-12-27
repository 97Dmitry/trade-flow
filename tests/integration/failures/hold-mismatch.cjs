const assert = require("node:assert/strict");
const { api } = require("../../support/apps.cjs");
const { snapshot } = require("../../support/bid-proof.cjs");

const { LedgerWriter, HoldInvariantError } = api("@tradeflow/ledger");
const { log } = api("@tradeflow/platform");

exports.checkHoldMismatch = async (app, db, auctionId, submit) => {
  const ledger = app.get(LedgerWriter);
  const bind = ledger.inTransaction;
  const report = log.error;
  const diagnostics = [];
  const state = () => snapshot({ rows: db.query.bind(db) });
  const before = await state();
  let fault;

  ledger.inTransaction = function (manager) {
    const operations = bind.call(this, manager);
    const lock = operations.lockForBid.bind(operations);

    operations.lockForBid = async (input) => {
      if (input.auctionId !== auctionId) return lock(input);
      assert.ok(input.leader);

      // Реальный резерв блокируется и проверяется ledger. Меняем только ожидаемую ставку.
      try {
        return await lock({ ...input, leader: { ...input.leader, bidId: "wrong-bid" } });
      } catch (error) {
        fault = error;
        throw error;
      }
    };

    return operations;
  };

  log.error = function (entry, ...rest) {
    if (entry?.code === "FIN-03") diagnostics.push(entry);

    return report.call(this, entry, ...rest);
  };

  try {
    const response = await submit();

    assert.ok(fault instanceof HoldInvariantError);
    const requestId = response.headers.get("x-request-id");

    assert.ok(requestId);
    assert.deepEqual(await response.json(), {
      code: "INTERNAL_ERROR",
      message: "Внутренняя ошибка сервера",
      requestId,
    });
    assert.deepEqual(diagnostics, [
      { operation: "PLACE_BID", auctionId, code: "FIN-03", requestId },
    ]);
    assert.deepEqual(await state(), before);
  } finally {
    ledger.inTransaction = bind;
    log.error = report;
  }

  console.log(
    "FIN-03: несогласованный резерв, откат с квитанцией, сигнал по requestId, безопасный 500",
  );
};
