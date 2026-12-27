import { Injectable, OnModuleInit, OnModuleDestroy, Logger, Inject } from "@nestjs/common";
import Redis from "ioredis";

export interface RedisStreamMessage {
  eventId: string;
  stream: string;
  aggregateId: string;
  version: number | string;
  payload: Record<string, unknown>;
  occurredAt: string;
}

export const OUTBOX_DISPATCHER = Symbol("OUTBOX_DISPATCHER");

export interface OutboxDispatcher {
  readonly streams: readonly string[];
  dispatch(message: RedisStreamMessage): void;
}

@Injectable()
export class OutboxSubscriber implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxSubscriber.name);
  private redis: Redis | null = null;
  private subscribed = false;

  get connected() {
    return this.subscribed && this.redis?.status === "ready";
  }

  constructor(@Inject(OUTBOX_DISPATCHER) private readonly dispatcher: OutboxDispatcher) {}

  onModuleInit() {
    this.redis = new Redis(process.env.REDIS_URL || "redis://redis:6379");
    this.redis.on("error", () => this.logger.warn("Broker unavailable"));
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

    const channels = this.dispatcher.streams.map((stream) => `stream:${stream}`);

    this.redis.on("close", () => {
      this.subscribed = false;
    });
    this.redis.on("ready", () => {
      void this.redis
        ?.subscribe(...channels)
        .then(() => {
          this.subscribed = true;
        })
        .catch(() => this.logger.warn("Subscription failed"));
    });

    this.redis.on("message", (channel: string, message: string) => {
      try {
        const parsed: RedisStreamMessage = JSON.parse(message);

        if (typeof parsed.stream !== "string" || channel !== `stream:${parsed.stream}`) {
          this.logger.warn("Broker stream mismatch");

          return;
        }

        this.dispatcher.dispatch(parsed);
      } catch {
        this.logger.error("Invalid broker message");
      }
    });
  }
}
