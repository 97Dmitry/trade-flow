import { HoldInvariantError } from "@tradeflow/ledger";
import type { ParticipantNotice } from "@tradeflow/notifications";
import type { RecordedDeal } from "../ports/auction-repository.port";
import type { AuctionTransactions } from "../ports/auction-transaction.port";
import type { SettlementResult } from "./settlement-result";

export class SettlementFailure extends Error {
  readonly code: "FIN-03" | "SETTLEMENT_FAILED";

  constructor(
    readonly auctionId: string,
    cause: unknown,
  ) {
    super("Settlement failed", { cause });
    this.code = cause instanceof HoldInvariantError ? cause.code : "SETTLEMENT_FAILED";
  }
}

export class CloseAuctionHandler {
  constructor(private readonly unit: AuctionTransactions) {}

  async closeNext(): Promise<SettlementResult> {
    let failedId: string | undefined;

    try {
      return await this.unit.run(async (tx) => {
        const store = tx.auctions;

        // UnitOfWork может повторить транзакцию и выбрать другой лот.
        failedId = undefined;
        const lot = await store.lockNextDue();
        if (!lot) return false;

        const auctionId = lot.id;

        failedId = auctionId;
        const sellerOrgId = lot.state.sellerOrgId;
        const leader = await store.leader(lot);

        await tx.ledger.lockForBid({
          orgId: sellerOrgId,
          auctionId,
          leader: leader && {
            bidId: leader.bidId,
            orgId: leader.orgId,
            amountMinor: leader.price.toString(),
          },
        });
        const now = await tx.clock.now();
        const result = lot.close(leader, now);
        if (!result) return false;

        const { winner, auction, outcome } = result;
        const wallets = [];
        let deal: RecordedDeal | undefined;

        if (winner) {
          const payment = await tx.ledger.settle({
            at: now,
            buyerOrgId: winner.orgId,
            sellerOrgId,
            auctionId,
            amountMinor: winner.price.toString(),
          });

          wallets.push(...payment.wallets);
          deal = await store.recordDeal(result, payment.transactionId);
        }

        await store.save(auction);
        const eventId = await tx.outbox.append(auction.event, wallets);
        for (const orgId of winner ? [sellerOrgId, winner.orgId] : [sellerOrgId])
          await tx.audit.append({
            actorId: null,
            orgId,
            requestId: null,
            entityId: auctionId,
            action: outcome,
            changes: { amountMinor: winner?.price.toString() },
          });
        await tx.integration.append(auction, winner ?? undefined, deal);
        const transition = { auctionId, eventId, version: auction.state.version };
        const notices: ParticipantNotice[] = [{ ...transition, kind: outcome, orgId: sellerOrgId }];
        if (winner)
          notices.push(
            { ...transition, kind: "WON", orgId: winner.orgId },
            { ...transition, kind: "LOST" },
          );
        await tx.notifications.record(...notices);

        return { auctionId, outcome, lagMs: result.lagMs };
      });
    } catch (error) {
      if (!failedId) throw error;
      throw new SettlementFailure(failedId, error);
    }
  }

  recordRetry(failure: SettlementFailure, delayMs: number) {
    return this.unit.run((tx) => tx.auctions.retry(failure.auctionId, failure.code, delayMs));
  }
}
