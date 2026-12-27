import type { AuctionChanged } from "../../domain";
import type { OutboxService } from "@tradeflow/platform";
import type { EntityManager } from "typeorm";

export async function publishChanges(
  manager: EntityManager,
  outbox: OutboxService,
  event: AuctionChanged | null,
  wallets: readonly { orgId: string; version: string }[] = [],
) {
  if (!event) throw new Error("Missing auction event");

  const occurredAt = new Date(event.occurredAt);
  const { eventId } = await outbox.save(manager, {
    stream: "auction",
    aggregateId: event.auctionId,
    version: event.version,
    occurredAt,
    payload: {
      reason: event.reason,
      amountMinor: event.price.toString(),
      bidCount: event.bidCount,
      endsAt: new Date(event.endsAt),
      status: event.status,
    },
  });
  for (const wallet of wallets)
    await outbox.save(manager, {
      stream: "wallet",
      aggregateId: wallet.orgId,
      version: wallet.version,
      occurredAt,
      payload: {},
    });

  return eventId;
}
