import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { DatabaseService } from "@tradeflow/platform";
import { OutboxSubscriber } from "@tradeflow/platform";

@Injectable()
export class HealthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly subscriber: OutboxSubscriber,
  ) {}

  async live() {
    return { status: "live", time: new Date().toISOString() };
  }

  async ready() {
    try {
      await this.db.ping();

      return {
        status: "ready",
        database: "connected",
        redis: this.subscriber.connected ? "connected" : "degraded",
        time: new Date().toISOString(),
      };
    } catch {
      throw new ServiceUnavailableException("Database unavailable");
    }
  }
}
