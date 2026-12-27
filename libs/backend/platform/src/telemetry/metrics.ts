import { Counter, Gauge, Histogram, Registry } from "@prometheus-io/client";

const registry = new Registry();
const registers = [registry];
let lastSnapshot: number | undefined;
const buckets = [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.3, 0.5, 1, 2, 5, 10, 30];

// Метки определяются кодом. Идентификаторы команд и ресурсов остаются в логах.
export const metrics = {
  registry,
  taskTimestamp: new Gauge({
    registers,
    name: "tf_task_timestamp_seconds",
    help: "Completion time of the last attempt, including failed attempts",
    labelNames: ["operation", "action"],
  }),
  taskSuccess: new Gauge({
    registers,
    name: "tf_task_success",
    help: "Result of the last attempt. No sample until actually attempted.",
    labelNames: ["operation", "action"],
  }),
  observeTask(
    operation: string,
    action: "cycle" | "read" | "write" | "commit" | "lag",
    ok: boolean,
  ) {
    this.taskTimestamp.set({ operation, action }, Date.now() / 1000);
    this.taskSuccess.set({ operation, action }, ok ? 1 : 0);
  },
  joined: new Gauge({
    registers,
    name: "tf_consumer_joined",
    help: "Active membership in the consumer group",
    labelNames: ["consumer"],
  }),
  groupLag: new Gauge({
    registers,
    name: "tf_consumer_lag_records",
    help: "Sum of remaining records from the committed offsets; NaN if unknown",
    labelNames: ["consumer"],
  }),
  searchLag: new Gauge({
    registers,
    name: "tf_search_lag_seconds",
    help: "Greatest of pending publication age and duration of observed projection lag",
  }),
  search: new Histogram({
    registers,
    name: "tf_search_seconds",
    help: "Catalog request time",
    buckets,
    labelNames: ["source"],
  }),
  pit: new Gauge({ registers, name: "tf_search_pit_active", help: "Live catalog snapshots" }),
  searchOutcome: new Counter({
    registers,
    name: "tf_search_outcomes_total",
    help: "Search fallback, shadow comparison and indexing outcomes",
    labelNames: ["outcome"],
  }),
  http: new Histogram({
    registers,
    name: "tf_http_seconds",
    help: "HTTP request time",
    buckets,
    labelNames: ["operation", "status"],
  }),
  bid: new Histogram({
    registers,
    name: "tf_bid_seconds",
    help: "Bid command including database commit",
    buckets,
  }),
  lock: new Histogram({
    registers,
    name: "tf_auction_lock_seconds",
    help: "Bid SELECT FOR UPDATE including network round trip",
    buckets,
  }),
  failures: new Counter({
    registers,
    name: "tf_rejections_total",
    help: "Unsuccessful HTTP responses",
    labelNames: ["code"],
  }),
  replays: new Counter({ registers, name: "tf_replays_total", help: "Idempotent replies" }),
  retries: new Counter({
    registers,
    name: "tf_transaction_retries_total",
    help: "Transaction retries",
    labelNames: ["code"],
  }),
  timeouts: new Counter({ registers, name: "tf_lock_timeouts_total", help: "Lock timeouts" }),
  closing: new Histogram({
    registers,
    name: "tf_close_lag_seconds",
    help: "Deadline to settlement decision, committed auctions",
    buckets,
  }),
  pending: new Gauge({ registers, name: "tf_outbox_pending", help: "Unpublished events" }),
  deliveryPending: new Gauge({
    registers,
    name: "tf_notification_pending",
    help: "Outstanding notification signals",
  }),
  deliveryAge: new Gauge({
    registers,
    name: "tf_notification_oldest_seconds",
    help: "Age of the oldest unconfirmed notification signal",
  }),
  deliveries: new Counter({
    registers,
    name: "tf_notification_delivery_total",
    help: "Notification delivery outcomes",
    labelNames: ["result"],
  }),
  deliveryDelay: new Histogram({
    registers,
    name: "tf_notification_delay_seconds",
    help: "Notification recorded to Redis publish acknowledgement",
    buckets,
  }),
  consumerRetries: new Counter({
    registers,
    name: "tf_consumer_retries_total",
    help: "Consumer partition retries",
    labelNames: ["consumer"],
  }),
  quarantine: new Counter({
    registers,
    name: "tf_quarantined_total",
    help: "Durably quarantined incidents",
    labelNames: ["consumer", "reason"],
  }),
  kafkaPending: new Gauge({
    registers,
    name: "tf_kafka_pending",
    help: "Unconfirmed integration events",
  }),
  kafkaAge: new Gauge({
    registers,
    name: "tf_kafka_oldest_seconds",
    help: "Oldest unconfirmed integration event age",
  }),
  projectionLag: new Gauge({
    registers,
    name: "tf_projection_lag",
    help: "Records behind the last measured end",
    labelNames: ["topic", "partition"],
  }),
  projectionAge: new Gauge({
    registers,
    name: "tf_projection_queue_age_seconds",
    help: "Age of oldest pending integration record",
    labelNames: ["consumer"],
  }),
  kafkaRelay: new Counter({
    registers,
    name: "tf_kafka_relay_total",
    help: "Delivery attempts",
    labelNames: ["result"],
  }),
  oldest: new Gauge({
    registers,
    name: "tf_outbox_age_seconds",
    help: "Age of oldest unpublished event",
  }),
  sockets: new Gauge({ registers, name: "tf_sockets", help: "Connected Socket.IO clients" }),
  discrepancies: new Gauge({
    registers,
    name: "tf_ledger_discrepancies",
    help: "Latest reconciliation mismatch count",
    labelNames: ["invariant"],
  }),
  reconciledAt: new Gauge({
    registers,
    name: "tf_reconciled_timestamp_seconds",
    help: "Last completed reconciliation, Unix seconds",
  }),
  reconciledCleanAt: new Gauge({
    registers,
    name: "tf_reconciled_clean_timestamp_seconds",
    help: "Last reconciliation without discrepancies, Unix seconds",
  }),
  reconcileDuration: new Histogram({
    registers,
    name: "tf_reconcile_seconds",
    help: "Scheduled ledger scan duration",
    labelNames: ["outcome"],
    buckets: [...buckets, 60, 120, 300],
  }),
  reconcileSkips: new Counter({
    registers,
    name: "tf_reconcile_skips_total",
    help: "Skipped scheduled scans",
    labelNames: ["reason"],
  }),
  reconcileErrors: new Counter({
    registers,
    name: "tf_reconcile_errors_total",
    help: "Failed scheduled scans or coordination errors",
  }),
  reconcileAge: new Gauge({
    registers,
    name: "tf_reconcile_age_seconds",
    help: "Age of last completed ledger scan, seconds",
    collect() {
      this.set(lastSnapshot === undefined ? NaN : Math.max(0, Date.now() / 1000 - lastSnapshot));
    },
  }),
  recordSnapshot(seconds: number) {
    lastSnapshot = seconds;
    this.reconciledAt.set(seconds);
  },
  workerFailures: new Counter({
    registers,
    name: "tf_worker_errors_total",
    help: "Unsuccessful worker operations",
    labelNames: ["operation"],
  }),
};
