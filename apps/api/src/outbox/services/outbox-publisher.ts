import { Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { OutboxService } from './outbox.service';
import { begin, finish, log, metrics } from '../../core/telemetry';

@Injectable()
export class OutboxPublisher {
  private redis!: Redis;
  constructor(private outbox: OutboxService) {}
  onModuleInit() {
    this.redis = new Redis(process.env.REDIS_URL || 'redis://redis:6379', {
      enableOfflineQueue: false,
      commandTimeout: 2000,
      maxRetriesPerRequest: 1,
    });
    this.redis.on('error', () =>
      log.warn({ operation: 'redis.connect', code: 'BROKER_UNAVAILABLE' }),
    );
  }
  onModuleDestroy() {
    this.redis?.disconnect();
  }
  async publishBatch() {
    const batch = await this.outbox.claim();
    const results = await Promise.allSettled(
      batch.map(async (e) => {
        const scope = begin('outbox.publish', e.correlation_id ?? e.event_id, e.traceparent);
        const start = performance.now();
        const message = JSON.stringify({
          eventId: e.event_id,
          stream: e.stream,
          aggregateId: e.aggregate_id,
          version: e.stream === 'auction' ? Number(e.version) : e.version,
          payload: e.payload,
          occurredAt: e.occurred_at,
        });
        let sent = false;
        try {
          await this.redis.publish(`stream:${e.stream}`, message);
          sent = true;
        } catch {
          scope.code = 'BROKER_UNAVAILABLE';
        }
        try {
          const confirmed = await this.outbox.complete(e.event_id, e.lease_token, sent);
          if (!confirmed) scope.code = 'LEASE_LOST';
          return confirmed;
        } catch (error) {
          scope.code = 'LEASE_CONFIRM_FAILED';
          throw error;
        } finally {
          if (scope.code) metrics.workerFailures.inc({ operation: 'outbox.publish' });
          finish(scope, 'outbox.publish', performance.now() - start, { eventId: e.event_id });
        }
      }),
    );
    if (results.some((r) => r.status === 'rejected' || !r.value)) return false;
    return batch.length === 50;
  }
}
