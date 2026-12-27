const assert = require("node:assert/strict");
const { setTimeout: pause } = require("node:timers/promises");
const { worker } = require("../../support/apps.cjs");

const { CloseAuctionHandler, SettlementFailure } = worker("@tradeflow/auction");
const { closeDueAuction } = worker("./dist/jobs/close-due-auctions.job.js");
const { poll } = worker("./dist/runtime/poll.js");

exports.checkSettlementRetry = async (f) => {
  const handler = f.app.get(CloseAuctionHandler);
  const buyer = await f.account("Покупатель с повторным расчётом");
  // Эти два лота идут раньше остальных фикстур в общей очереди изолированного runner.
  const { now } = await f.one("SELECT clock_timestamp() AS now");
  const start = +now - 86_400_000;

  f.clock(start);
  const first = await f.lot();

  assert.equal((await f.bid(buyer, first)).status, 201);
  f.clock(start + 1000);
  const second = await f.lot();

  f.clock(null);
  const before = await f.inspect(first);
  const wallet = await f.wallet(buyer);
  const { earliest } = await f.one("SELECT clock_timestamp() + interval '5 seconds' AS earliest");
  const bind = f.ledger.inTransaction;
  const fault = new Error("test failure after SETTLE");

  f.ledger.inTransaction = function (manager) {
    const operations = bind.call(this, manager);
    const settle = operations.settle.bind(operations);

    operations.settle = async (input) => {
      const result = await settle(input);
      if (input.auctionId === first) throw fault;

      return result;
    };

    return operations;
  };

  const controller = new AbortController();
  let failure;

  try {
    await poll(controller.signal, "settlement", async () => {
      try {
        return await closeDueAuction(handler);
      } catch (error) {
        failure = error;
        throw error;
      } finally {
        controller.abort();
      }
    });
  } finally {
    f.ledger.inTransaction = bind;
  }

  assert.ok(failure instanceof SettlementFailure);
  assert.equal(failure.cause, fault);
  assert.equal(failure.auctionId, first);
  assert.deepEqual(await f.inspect(first), before);
  assert.deepEqual(await f.wallet(buyer), wallet);
  const retry = () =>
    f.one(
      `
        SELECT
          last_close_error,
          next_retry_at,
          ceil(
            extract(epoch FROM next_retry_at - clock_timestamp()) * 1000
          )::int AS remaining
        FROM auctions
        WHERE id = $1
      `,
      [first],
    );
  const scheduled = await retry();

  assert.equal(scheduled.last_close_error, "SETTLEMENT_FAILED");
  assert.ok(scheduled.next_retry_at >= earliest);
  assert.ok(scheduled.remaining > 0 && scheduled.remaining <= 5000);
  assert.equal(await closeDueAuction(handler), true);
  assert.equal((await f.inspect(second)).status, "UNSOLD");
  assert.deepEqual(await f.inspect(first), before);
  const { remaining } = await retry();

  assert.ok(remaining > 0);
  await pause(remaining + 10);
  assert.equal(await closeDueAuction(handler), true);
  const sold = await f.inspect(first);

  assert.deepEqual([sold.status, sold.active, sold.deals, sold.settlements], ["SOLD", 0, 1, 1]);
  assert.deepEqual(await retry(), { last_close_error: null, next_retry_at: null, remaining: null });
  await f.verify();
  console.log("Закрытие: сбой после SETTLE, обработка следующего лота, повтор и один расчёт");
};
