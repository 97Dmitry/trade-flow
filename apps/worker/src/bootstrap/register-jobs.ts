import type { INestApplicationContext } from "@nestjs/common";
import { CloseAuctionHandler } from "@tradeflow/auction";
import { OutboxPublisher, OutboxService } from "@tradeflow/platform";
import { closeDueAuction } from "../jobs/close-due-auctions.job";
import { measureOutbox } from "../jobs/publish-outbox.job";
import { observeLedger } from "../jobs/reconcile-ledger.job";
import { poll } from "../runtime/poll";

export async function runJobs(app: INestApplicationContext, signal: AbortSignal) {
  const settlement = app.get(CloseAuctionHandler);
  const publisher = app.get(OutboxPublisher);
  const outbox = app.get(OutboxService);

  await Promise.all([
    poll(signal, "settlement", () => closeDueAuction(settlement)),
    poll(signal, "outbox", () => publisher.publishBatch()),
    poll(signal, "outbox.stats", () => measureOutbox(outbox), 3000),
    poll(signal, "reconcile", observeLedger, 5000),
  ]);
}
