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
      if (await current.run(scope, run)) {
        if (name === "settlement") finish(scope, name, performance.now() - start);
        continue;
      }
    } catch {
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
