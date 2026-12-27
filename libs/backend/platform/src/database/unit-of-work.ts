import { Injectable } from "@nestjs/common";
import { setTimeout as delay } from "node:timers/promises";
import type { EntityManager } from "typeorm";
import { AppDataSource } from "./data-source";
import { metrics } from "../telemetry";

export class RetryableTransactionError extends Error {
  constructor(cause: unknown) {
    super("Transaction could not acquire locks or commit", { cause });
  }
}

@Injectable()
export class UnitOfWork {
  snapshot<T>(
    work: (manager: EntityManager) => Promise<T>,
    source = AppDataSource.manager,
  ): Promise<T> {
    return source.transaction("REPEATABLE READ", async (manager) => {
      await manager.query("SET TRANSACTION READ ONLY");

      return work(manager);
    });
  }

  async run<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await AppDataSource.transaction("READ COMMITTED", async (manager) => {
          await manager.query(`SET LOCAL lock_timeout = '5s'`);

          return work(manager);
        });
      } catch (error) {
        const { code } = error as { code?: string };
        if (code !== "40P01" && code !== "40001" && code !== "55P03") throw error;

        if (attempt === 3 || code === "55P03") {
          if (code === "55P03") metrics.timeouts.inc();
          throw new RetryableTransactionError(error);
        }

        metrics.retries.inc({ code });
        await delay(10 + Math.random() * attempt * 30);
      }
    }
  }
}
