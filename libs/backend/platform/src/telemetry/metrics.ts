import { Counter, Gauge, Histogram, Registry } from 'prom-client';

const registry = new Registry();
const registers = [registry];
const buckets = [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.3, 0.5, 1, 2, 5, 10, 30];

// Метки определяются кодом. Идентификаторы команд и ресурсов остаются в логах.
export const metrics = {
  registry,
  http: new Histogram({
    registers,
    name: 'tf_http_seconds',
    help: 'HTTP request time',
    buckets,
    labelNames: ['operation', 'status'],
  }),
  bid: new Histogram({
    registers,
    name: 'tf_bid_seconds',
    help: 'Bid command including database commit',
    buckets,
  }),
  lock: new Histogram({
    registers,
    name: 'tf_auction_lock_seconds',
    help: 'Bid SELECT FOR UPDATE including network round trip',
    buckets,
  }),
  failures: new Counter({
    registers,
    name: 'tf_rejections_total',
    help: 'Unsuccessful HTTP responses',
    labelNames: ['code'],
  }),
  replays: new Counter({ registers, name: 'tf_replays_total', help: 'Idempotent replies' }),
  retries: new Counter({
    registers,
    name: 'tf_transaction_retries_total',
    help: 'Transaction retries',
    labelNames: ['code'],
  }),
  timeouts: new Counter({ registers, name: 'tf_lock_timeouts_total', help: 'Lock timeouts' }),
  closing: new Histogram({
    registers,
    name: 'tf_close_lag_seconds',
    help: 'Deadline to settlement decision, committed auctions',
    buckets,
  }),
  pending: new Gauge({ registers, name: 'tf_outbox_pending', help: 'Unpublished events' }),
  oldest: new Gauge({
    registers,
    name: 'tf_outbox_age_seconds',
    help: 'Age of oldest unpublished event',
  }),
  sockets: new Gauge({ registers, name: 'tf_sockets', help: 'Connected Socket.IO clients' }),
  discrepancies: new Gauge({
    registers,
    name: 'tf_ledger_discrepancies',
    help: 'Latest reconciliation mismatch count',
    labelNames: ['invariant'],
  }),
  reconciledAt: new Gauge({
    registers,
    name: 'tf_reconciled_timestamp_seconds',
    help: 'Last completed reconciliation, Unix seconds',
  }),
  workerFailures: new Counter({
    registers,
    name: 'tf_worker_errors_total',
    help: 'Unsuccessful worker operations',
    labelNames: ['operation'],
  }),
};
