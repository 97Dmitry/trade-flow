// Точки прерывания существуют только в дочернем процессе интеграционного теста.
require("./database.cjs");
const { worker } = require("./apps.cjs");

const { LedgerWriter } = worker("@tradeflow/ledger");
const { CloseAuctionHandler } = worker("@tradeflow/auction");
const { OutboxService } = worker("@tradeflow/platform");
const stop = (at) => new Promise(() => process.send(at));
const mode = process.argv[2];
if (mode === "settle") {
  const bind = LedgerWriter.prototype.inTransaction;

  LedgerWriter.prototype.inTransaction = function (m) {
    const operations = bind.call(this, m);
    const settle = operations.settle.bind(operations);

    operations.settle = async (input) => {
      await settle(input);

      return stop("settle");
    };

    return operations;
  };
} else if (mode === "deal") {
  const {
    PgAuctionRepository,
  } = require("../../libs/backend/auction/dist/infrastructure/persistence/pg-auction.repository.js");
  const record = PgAuctionRepository.prototype.recordDeal;

  PgAuctionRepository.prototype.recordDeal = async function (...args) {
    await record.apply(this, args);

    return stop("deal");
  };
} else if (mode === "committed") {
  const close = CloseAuctionHandler.prototype.closeNext;

  CloseAuctionHandler.prototype.closeNext = async function () {
    return (await close.call(this)) ? stop("committed") : false;
  };
} else if (mode === "published") {
  const complete = OutboxService.prototype.complete;

  OutboxService.prototype.complete = async function (id, token, sent) {
    if (sent && id === process.argv[3]) return stop("published");

    return complete.call(this, id, token, sent);
  };
} else throw Error("Unknown interruption");
worker("./dist/main.js");
