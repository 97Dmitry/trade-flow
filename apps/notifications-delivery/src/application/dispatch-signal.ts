import type { RedisStreamMessage } from "@tradeflow/platform";

export type Signal = {
  event_id: string;
  recipient_id: string;
  org_id: string;
  recorded_at: Date;
  lease_token: string;
};
interface Sender {
  finish(row: Signal, sent: boolean): Promise<boolean>;
}

export async function dispatchSignal(
  queue: Sender,
  row: Signal,
  publish: (msg: RedisStreamMessage) => Promise<number>,
) {
  let sent = false;

  try {
    await publish({
      eventId: row.event_id,
      stream: "notifications",
      aggregateId: row.recipient_id,
      version: 1,
      payload: { orgId: row.org_id },
      occurredAt: row.recorded_at.toISOString(),
    });
    sent = true;
  } catch {
    // При потере подтверждения допустим повтор сигнала. Публикация не меняет ленту.
  }

  if (!(await queue.finish(row, sent))) return "expired";

  return sent ? "delivered" : "retry";
}
