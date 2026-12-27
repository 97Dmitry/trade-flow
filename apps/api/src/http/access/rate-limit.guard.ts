import { Injectable, HttpException } from "@nestjs/common";
import Redis from "ioredis";

@Injectable()
export class RateLimiter {
  private redis?: Redis;
  private window = 0;
  private counts = new Map<string, number>();

  onModuleInit() {
    if (process.env.REDIS_URL) {
      this.redis = new Redis(process.env.REDIS_URL, {
        enableOfflineQueue: false,
        commandTimeout: 300,
      });
      this.redis.on("error", () => {
        /* Локальный лимит действует и при сбое Redis. */
      });
    }
  }

  onModuleDestroy() {
    this.redis?.disconnect();
  }

  async check(action: "login" | "register" | "bid" | "analytics", identity: string) {
    const limit = Number(
      action === "analytics"
        ? (process.env.ANALYTICS_LIMIT ?? 120)
        : action === "bid"
          ? (process.env.BID_LIMIT ?? 30)
          : (process.env.LOGIN_LIMIT ?? 10),
    );
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("Invalid rate limit");

    const minute = Math.floor(Date.now() / 60000);

    if (this.window !== minute) {
      this.counts.clear();
      this.window = minute;
    }

    const key = `tf:rate:${minute}:${action}:${identity}`;
    const count = (this.counts.get(key) ?? 0) + 1;
    if (this.counts.has(key) || this.counts.size < 50000) this.counts.set(key, count);
    else throw new HttpException("Слишком много запросов", 429);

    let total = count;

    if (count <= limit && this.redis?.status === "ready") {
      try {
        total = Math.max(
          count,
          Number(
            await this.redis.eval(
              "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],120) end; return n",
              1,
              key,
            ),
          ),
        );
      } catch {
        /* Счётчик процесса обновлён до вызова Redis. */
      }
    }

    if (total > limit) throw new HttpException("Слишком много запросов", 429);
  }
}
