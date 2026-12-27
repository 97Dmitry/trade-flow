import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { validateRuntime, log, startTracing, stopTracing } from "@tradeflow/platform";
import { configureDatabase, OutboxEntity } from "@tradeflow/platform/persistence";
import { ledgerEntities } from "@tradeflow/ledger/persistence";
import { auctionEntities } from "@tradeflow/auction/persistence";
import { WorkerModule } from "./worker.module";
import { runJobs } from "./bootstrap/register-jobs";
import { workerMetrics } from "./runtime/metrics-server";

async function run() {
  validateRuntime("worker");
  configureDatabase([OutboxEntity, ...auctionEntities, ...ledgerEntities]);
  startTracing("worker");
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: false,
    abortOnError: false,
  });

  try {
    const stopMetrics = await workerMetrics();
    const shutdown = new AbortController();
    const stop = () => shutdown.abort();

    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);

    try {
      await runJobs(app, shutdown.signal);
    } finally {
      stop();
      await stopMetrics();
    }
  } finally {
    await app.close();
    await stopTracing();
  }
}

void run().catch(() => {
  log.error({ operation: "worker.start", code: "BOOTSTRAP_FAILED" });
  process.exit(1);
});
