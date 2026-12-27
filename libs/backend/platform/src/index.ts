export { AppDataSource } from "./database/data-source";
export { UnitOfWork, RetryableTransactionError } from "./database/unit-of-work";
export { TimeService } from "./database/db-clock";
export { DatabaseService } from "./database/database.service";
export { validateRuntime } from "./config/runtime";
export { cursorFor } from "./queries/cursor";
export { QueryError } from "./queries/query-error";
export { page, period, type Page, type Period } from "./queries/pagination";
export * from "./outbox";
export * from "./telemetry";
export { workerMetrics } from "./telemetry/metrics-server";
export { RedisPublisher } from "./messaging/redis-publisher";
export * from "./idempotency/command-receipt";
export { PgIdempotencyStore } from "./idempotency/pg-idempotency-store";
export { fingerprint } from "./idempotency/fingerprint";
export { appendIntegration } from "./messaging/integration-log";
export * from "./messaging/kafka/client";
export { ProjectionReader, type EventSource } from "./messaging/kafka/reader";
export { ProjectionConflict } from "./messaging/kafka/quarantine";
export { projectionControl, ProjectionClient, type ControlAccess } from "./messaging/kafka/control";
export {
  groupLag,
  pendingRecords,
  partitionVector,
  validateVector,
  type Position,
} from "./messaging/kafka/positions";
export { KafkaRelay, queueSelection } from "./messaging/kafka/relay";
export type { IntegrationEvent, NotificationRecorded, Snapshot } from "@tradeflow/contracts/events";
