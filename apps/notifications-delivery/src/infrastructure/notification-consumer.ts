import { setTimeout as delay } from "node:timers/promises";
import { ProjectionReader, begin, brokerAccess, finish, metrics, log } from "@tradeflow/platform";
import { recordDelivery, type Inbox } from "../application/record-delivery";

export async function consume(url: string, inbox: Inbox, signal: AbortSignal) {
  const auth = brokerAccess("notifications");

  while (!signal.aborted) {
    const reader = new ProjectionReader(url, auth, "tf.local.notifications.live", [
      "notifications",
    ]);

    try {
      await reader.run(async (event, source) => {
        const start = performance.now();
        const scope = begin(
          "notification.record",
          source.correlationId ?? event.eventId,
          source.traceparent,
        );

        try {
          const saved = await recordDelivery(inbox, event);

          metrics.deliveries.inc({ result: saved ? "received" : "duplicate" });
        } catch (error) {
          scope.code = "RECORD_FAILED";
          throw error;
        } finally {
          finish(scope, "notification.record", performance.now() - start, {
            eventId: event.eventId,
          });
        }
      }, signal);
    } catch (error) {
      log.warn({
        code:
          error instanceof Error && error.message === "RANGE_LOST"
            ? "NOTIFICATION_RANGE_LOST"
            : "CONSUMER_UNAVAILABLE",
      });
      await delay(1000, undefined, { signal }).catch(() => {});
    }
  }
}
