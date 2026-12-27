import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { log, startTracing, stopTracing, workerMetrics, brokerAccess } from "@tradeflow/platform";
import { DeliveryModule } from "./delivery.module";
import { PgInbox } from "./infrastructure/pg-inbox";
import { consume } from "./infrastructure/notification-consumer";
import { dispatch } from "./infrastructure/redis-signal.publisher";

async function run() {
  const url = process.env.DELIVERY_DATABASE_URL;
  if (!url || !process.env.REDIS_URL) throw Error("Missing delivery configuration");
  brokerAccess("notifications");
  const stop = new AbortController();
  for (const event of ["SIGTERM", "SIGINT"]) process.once(event, () => stop.abort());
  const app = await NestFactory.createApplicationContext(DeliveryModule.register(url), {
    logger: false,
    abortOnError: false,
  });
  const inbox = app.get(PgInbox);

  startTracing("notifications");
  const close = await workerMetrics();

  try {
    await Promise.all([consume(url, inbox, stop.signal), dispatch(inbox, stop.signal)]);
  } finally {
    stop.abort();
    await Promise.all([close(), app.close(), stopTracing()]);
  }
}

void run().catch(() => {
  log.error({ code: "DELIVERY_FAILED" });
  process.exit(1);
});
