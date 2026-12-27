import { Injectable } from "@nestjs/common";
import { RedisPublisher } from "../messaging/redis-publisher";
import { begin, finish, metrics } from "../telemetry";
import { batchSize } from "./lease";
import { OutboxService } from "./pg-outbox";

@Injectable()
export class OutboxPublisher {
  private readonly redis = new RedisPublisher();

  constructor(private outbox: OutboxService) {}

  onModuleInit() {
    this.redis.connect();
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }

  async publishBatch() {
    const batch = await this.outbox.claim();
    const results = await Promise.allSettled(
      batch.map(async (e) => {
        const scope = begin("outbox.publish", e.correlation_id ?? e.event_id, e.traceparent);
        const start = performance.now();
        let sent = false;

        try {
          await this.redis.publish({
            eventId: e.event_id,
            stream: e.stream,
            aggregateId: e.aggregate_id,
            version: e.version,
            payload: e.payload,
            occurredAt: e.occurred_at.toISOString(),
          });
          sent = true;
        } catch {
          scope.code = "BROKER_UNAVAILABLE";
        }

        try {
          const confirmed = await this.outbox.complete(e.event_id, e.lease_token, sent);
          if (!confirmed) scope.code = "LEASE_LOST";

          return confirmed;
        } catch (error) {
          scope.code = "LEASE_CONFIRM_FAILED";
          throw error;
        } finally {
          metrics.observeTask("outbox", "write", !scope.code);
          if (scope.code) metrics.workerFailures.inc({ operation: "outbox.publish" });
          finish(scope, "outbox.publish", performance.now() - start, { eventId: e.event_id });
        }
      }),
    );
    if (results.some((r) => r.status === "rejected" || !r.value)) return false;

    return batch.length === batchSize;
  }
}
