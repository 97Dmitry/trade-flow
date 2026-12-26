import Redis from 'ioredis';
import { log } from '../telemetry';
import type { RedisStreamMessage } from './redis-subscriber';

export class RedisPublisher {
  private redis!: Redis;

  connect() {
    this.redis = new Redis(process.env.REDIS_URL || 'redis://redis:6379', {
      enableOfflineQueue: false,
      commandTimeout: 2000,
      maxRetriesPerRequest: 1,
    });
    this.redis.on('error', () =>
      log.warn({ operation: 'redis.connect', code: 'BROKER_UNAVAILABLE' }),
    );
  }

  publish(message: RedisStreamMessage) {
    return this.redis.publish(`stream:${message.stream}`, JSON.stringify(message));
  }

  disconnect() {
    this.redis?.disconnect();
  }
}
