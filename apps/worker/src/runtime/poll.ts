import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { current, finish, metrics } from "@tradeflow/platform";

/** Задания не накладываются сами на себя. При остановке даём завершиться текущей транзакции. */
export async function poll(
  signal: AbortSignal,
  name: string,
  run: () => Promise<boolean | void>,
  interval = 500,
) {
  while (!signal.aborted) {
    const start = performance.now();
    const scope = { requestId: randomUUID() };

    try {
      const more = await current.run(scope, run);

      metrics.observeTask(name, "cycle", true);
      if (name === "outbox.stats") metrics.observeTask(name, "read", true);

      if (more) {
        if (name === "settlement") finish(scope, name, performance.now() - start);
        continue;
      }
    } catch {
      metrics.observeTask(name, "cycle", false);
      if (name === "outbox.stats") metrics.observeTask(name, "read", false);
      metrics.workerFailures.inc({ operation: name });
      finish({ ...scope, code: "WORKER_RETRY" }, name, performance.now() - start);
    }

    try {
      await pause(interval, undefined, { signal });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
}
