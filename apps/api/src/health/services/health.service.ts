import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AppDataSource } from '../../data-source';
import { OutboxSubscriber } from '../../outbox';

@Injectable()
export class HealthService {
  constructor(private readonly subscriber: OutboxSubscriber) {}
  async live() {
    return { status: 'live', time: new Date().toISOString() };
  }

  async ready() {
    try {
      await AppDataSource.query('SELECT 1');
      return {
        status: 'ready',
        database: 'connected',
        redis: this.subscriber.connected ? 'connected' : 'degraded',
        time: new Date().toISOString(),
      };
    } catch {
      throw new ServiceUnavailableException('Database unavailable');
    }
  }
}
