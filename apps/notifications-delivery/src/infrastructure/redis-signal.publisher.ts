import { setTimeout as delay } from "node:timers/promises";
import { log, metrics, RedisPublisher } from "@tradeflow/platform";
import { dispatchSignal } from "../application/dispatch-signal";
import type { PgInbox } from "./pg-inbox";

export async function dispatch(queue: PgInbox, signal: AbortSignal) {
  const publisher = new RedisPublisher();

  publisher.connect();

  try {
    let nextReport = 0;

    while (!signal.aborted) {
      let wait = 250;

      try {
        if (Date.now() >= nextReport) {
          const { pending, age } = await queue.stats();

          metrics.deliveryPending.set(Number(pending));
          metrics.deliveryAge.set(Number(age));
          nextReport = Date.now() + 5000;
        }

        const work = await queue.claim();
        const outcomes = await Promise.allSettled(
          work.map(async (row) => {
            const result = await dispatchSignal(queue, row, (msg) => publisher.publish(msg));

            metrics.deliveries.inc({ result });
            if (result === "delivered")
              metrics.deliveryDelay.observe(
                Math.max(0, Date.now() - row.recorded_at.getTime()) / 1000,
              );
          }),
        );
        if (outcomes.some((item) => item.status === "rejected")) throw Error("Confirm failed");
        if (work.length === 16) continue;
      } catch {
        log.warn({ code: "DELIVERY_STORE_FAILED" });
        wait = 1000;
      }

      await delay(wait, undefined, { signal }).catch(() => {});
    }
  } finally {
    publisher.disconnect();
  }
}
