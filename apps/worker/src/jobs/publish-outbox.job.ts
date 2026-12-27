import { metrics, type OutboxService } from "@tradeflow/platform";

export async function measureOutbox(outbox: OutboxService) {
  const { count, oldestSeconds } = await outbox.backlog();

  metrics.pending.set(count);
  metrics.oldest.set(oldestSeconds);
}
