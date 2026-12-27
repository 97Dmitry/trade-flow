const assert = require("node:assert/strict");
const { test } = require("node:test");
const { HoldInvariantError } = require("@tradeflow/ledger");
const {
  CloseAuctionHandler,
  SettlementFailure,
} = require("../dist/application/close-auction/close-auction.handler");

test("Закрытие: повтор планируется отдельно, FIN-03 определяется по типу ошибки", async () => {
  for (const [cause, code] of [
    [new HoldInvariantError("mismatch"), "FIN-03"],
    [new Error("FIN-03: untrusted error message"), "SETTLEMENT_FAILED"],
  ]) {
    let transactions = 0;
    const retries = [];
    const auctions = {
      lockNextDue: async () => ({ id: "lot", state: { sellerOrgId: "seller" } }),
      leader: async () => {
        throw cause;
      },
      retry: async (...args) => retries.push(args),
    };
    const handler = new CloseAuctionHandler({
      run(work) {
        transactions++;

        return work({ auctions });
      },
    });
    let failure;

    await assert.rejects(handler.closeNext(), (error) => {
      assert.ok(error instanceof SettlementFailure);
      assert.equal(error.cause, cause);
      assert.equal(error.code, code);
      failure = error;

      return true;
    });
    assert.equal(transactions, 1);
    assert.deepEqual(retries, []);
    await handler.recordRetry(failure, 1234);
    assert.equal(transactions, 2);
    assert.deepEqual(retries, [["lot", code, 1234]]);
  }
});

test("Закрытие: ошибка до захвата лота при повторе не относится к прошлому лоту", async () => {
  const fault = new Error("lock failed");
  const handler = new CloseAuctionHandler({
    async run(work) {
      await work({
        auctions: {
          lockNextDue: async () => ({ id: "previous", state: {} }),
          leader: async () => {
            throw new Error("serialization failure");
          },
        },
      }).catch(() => {});

      return work({
        auctions: {
          lockNextDue: async () => {
            throw fault;
          },
        },
      });
    },
  });

  await assert.rejects(handler.closeNext(), (error) => error === fault);
});
