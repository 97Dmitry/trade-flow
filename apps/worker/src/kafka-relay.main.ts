import {
  KafkaRelay,
  brokerAccess,
  log,
  startTracing,
  stopTracing,
  projectionControl,
} from "@tradeflow/platform";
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
  const access = ["analytics", "search"]
    .filter((name) => process.env[name.toUpperCase() + "_CONTROL_DB"])
    .map((username) => ({
      url: process.env[username.toUpperCase() + "_CONTROL_DB"]!,
      secret: process.env[username.toUpperCase() + "_CONTROL_KEY"] ?? "",
      statusSecret: username === "search" ? process.env.SEARCH_STATUS_KEY : undefined,
      auth: {
        username,
        password: process.env[username.toUpperCase() + "_KAFKA_PASSWORD"]!,
        bootstrapBrokers: process.env.KAFKA_BROKERS!.split(","),
      },
    }));
  const control = access.length ? await projectionControl(url, access, "0.0.0.0", 9310) : null;

  try {
    await publishIntegrationEvents(relay, shutdown.signal);
  } finally {
    await Promise.all([stop(), relay.close(), control?.close(), stopTracing()]);
  }
}

void run().catch(() => {
  log.error({ code: "RELAY_FAILED" });
  process.exit(1);
});
