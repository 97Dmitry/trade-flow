// Точки прерывания существуют только в дочернем процессе интеграционного теста.
require('./integration/setup');
const { LedgerService } = require('../dist/src/ledger/services/ledger.service');
const { AuctionClosingWorker } = require('../dist/src/auction/services/auction-closing.worker');
const { OutboxService } = require('../dist/src/outbox/services/outbox.service');
const stop = (at) => new Promise(() => process.send(at));
const mode = process.argv[2];
if (mode === 'settle') {
  const settle = LedgerService.prototype.settle;
  LedgerService.prototype.settle = async function (...args) {
    await settle.apply(this, args);
    return stop('settle');
  };
} else if (mode === 'committed') {
  const close = AuctionClosingWorker.prototype.closeNext;
  AuctionClosingWorker.prototype.closeNext = async function () {
    return (await close.call(this)) ? stop('committed') : false;
  };
} else if (mode === 'published') {
  const complete = OutboxService.prototype.complete;
  OutboxService.prototype.complete = async function (id, token, sent) {
    if (sent && id === process.argv[3]) return stop('published');
    return complete.call(this, id, token, sent);
  };
} else throw Error('Unknown interruption');
require('../dist/src/worker');
