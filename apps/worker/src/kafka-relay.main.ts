import { KafkaRelay, brokerAccess, log, startTracing, stopTracing } from "@tradeflow/platform";
import { publishIntegrationEvents } from "./jobs/publish-integration-events.job";
import { workerMetrics } from "./runtime/metrics-server";

async function run() {
  if (process.env.KAFKA_RELAY_ENABLED !== "true") throw Error("Kafka relay disabled");

  const url = process.env.RELAY_DATABASE_URL;
  if (!url) throw Error("Missing relay database");

  const relay = new KafkaRelay(url, brokerAccess("relay"));
  const shutdown = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => shutdown.abort());
  startTracing("relay");
  const stop = await workerMetrics();

  try {
    await publishIntegrationEvents(relay, shutdown.signal);
  } finally {
    await Promise.all([stop(), relay.close(), stopTracing()]);
  }
}

void run().catch(() => {
  log.error({ code: "RELAY_FAILED" });
  process.exit(1);
});
