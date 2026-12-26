import { Injectable, OnModuleInit, OnModuleDestroy, Logger, Inject } from '@nestjs/common';
import Redis from 'ioredis';
import { EVENT_PUBLISHER } from './event-publisher';
import type { EventPublisher } from './event-publisher';

export interface RedisStreamMessage {
  eventId: string;
  stream: string;
  aggregateId: string;
  version: number | string;
  payload: Record<string, unknown>;
  occurredAt: string;
}

@Injectable()
export class OutboxSubscriber implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxSubscriber.name);
  private redis: Redis | null = null;
  private subscribed = false;

  get connected() {
    return this.subscribed && this.redis?.status === 'ready';
  }

  constructor(@Inject(EVENT_PUBLISHER) private readonly gateway: EventPublisher) {}

  onModuleInit() {
    this.redis = new Redis(process.env.REDIS_URL || 'redis://redis:6379');
    this.redis.on('error', () => this.logger.warn('Broker unavailable'));
    this.startListening();
  }

  onModuleDestroy() {
    if (this.redis) {
      this.redis.disconnect();
      this.redis = null;
    }
  }

  private startListening(): void {
    if (!this.redis) return;

    const channels = [
      'stream:auction',
      'stream:wallet',
      'stream:notifications',
      'stream:membership',
    ];

    this.redis.on('close', () => {
      this.subscribed = false;
    });
    this.redis.on('ready', () => {
      void this.redis
        ?.subscribe(...channels)
        .then(() => {
          this.subscribed = true;
        })
        .catch(() => this.logger.warn('Subscription failed'));
    });

    this.redis.on('message', (channel: string, message: string) => {
      try {
        const parsed: RedisStreamMessage = JSON.parse(message);
        this.dispatch(channel, parsed);
      } catch {
        this.logger.error('Invalid broker message');
      }
    });
  }

  private dispatch(channel: string, message: RedisStreamMessage): void {
    const payload = {
      ...message.payload,
      eventId: message.eventId,
      version: message.version,
      occurredAt: message.occurredAt,
    };

    switch (channel) {
      case 'stream:auction':
        this.gateway.publishToAuctionRoom(message.aggregateId, 'auction.changed', payload);
        break;
      case 'stream:wallet':
        this.gateway.publishToOrgRoom(message.aggregateId, 'wallet.changed', payload);
        break;
      case 'stream:notifications':
        this.gateway.publishToUser(message.aggregateId, 'notifications.changed', payload);
        break;
      case 'stream:membership':
        this.gateway.publishToOrgRoom(message.aggregateId, 'membership.revoked', payload);
        break;
      default:
        this.logger.warn(`Unknown Redis channel: ${channel}`);
    }
  }
}
