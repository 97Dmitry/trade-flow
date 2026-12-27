import { setTimeout as delay } from "node:timers/promises";
import { type KafkaRelay, metrics, log } from "@tradeflow/platform";

export async function publishIntegrationEvents(relay: KafkaRelay, signal: AbortSignal) {
  let observeAt = 0;

  while (!signal.aborted) {
    let wait = 500;

    try {
      const batch = await relay.flush();
      if (batch.claimed) metrics.observeTask("relay", "write", batch.published === batch.claimed);

      if (Date.now() >= observeAt) {
        await relay.observe();
        observeAt = Date.now() + 5000;
      }

      metrics.observeTask("relay", "cycle", true);
      if (batch.published) continue;
    } catch {
      metrics.observeTask("relay", "cycle", false);
      metrics.workerFailures.inc({ operation: "events.flush" });
      log.warn({ code: "RELAY_UNAVAILABLE" });
      wait = 2000;
    }

    await delay(wait, undefined, { signal }).catch(() => {});
  }
}
