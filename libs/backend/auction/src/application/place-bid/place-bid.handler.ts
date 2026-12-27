import { AuctionRejection, Price } from "../../domain";
import {
  AuctionNotFound,
  AuctionTransactions,
  type AuctionTransaction,
} from "../ports/auction-transaction.port";
import type { BidReceipt } from "./bid-receipt";
import type { PlaceBidCommand } from "./place-bid.command";

export class PlaceBidHandler {
  constructor(private readonly transactions: AuctionTransactions) {}

  async placeBid(command: PlaceBidCommand) {
    const { actorId, orgId, amountMinor, idempotencyKey: key, requestId } = command;
    const auctionId = command.auctionId.toLowerCase();
    const price = Price.parse(amountMinor);

    return this.transactions.execute(
      { operation: "PLACE_BID", auctionId, actorId, orgId, key, requestId, body: { amountMinor } },
      (tx) => this.accept(tx, { ...command, auctionId }, price),
    );
  }

  private async accept(
    tx: AuctionTransaction,
    command: PlaceBidCommand,
    price: Price,
  ): Promise<BidReceipt> {
    const { actorId, orgId, amountMinor, auctionId, requestId } = command;
    const lot = await tx.auctions.lock(auctionId);
    if (!lot || lot.state.publishedAt === null) throw new AuctionNotFound();
    if (await tx.lockAndCheckMembership(actorId, lot.state.sellerOrgId))
      throw new AuctionRejection("OWN_AUCTION", "Нельзя ставить на собственный лот");
    lot.assertBiddingOpen();
    const leader = await tx.auctions.leader(lot);
    const { available } = await tx.ledger.lockForBid({
      auctionId,
      orgId,
      leader: leader && {
        bidId: leader.bidId,
        orgId: leader.orgId,
        amountMinor: leader.price.toString(),
      },
    });
    // Время до ожидания блокировок не доказывает, что торги ещё открыты.
    const now = await tx.clock.now();
    const decision = lot.placeBid({ id: tx.newId(), orgId, price }, leader, now);
    if (price.minor > available) throw new InsufficientFunds();

    const {
      auction,
      accepted: { bidId, ordinal },
      release,
    } = decision;

    await tx.auctions.recordBid(decision, actorId);
    const { wallets } = await tx.ledger.replaceHold({
      auctionId,
      orgId,
      bidId,
      amountMinor,
      at: now,
    });

    await tx.auctions.save(auction);
    await tx.audit.append({
      actorId,
      orgId,
      requestId: requestId ?? null,
      entityId: auctionId,
      action: "BID_ACCEPTED",
      changes: { bidId, amountMinor, ordinal },
    });
    const eventId = await tx.outbox.append(auction.event, wallets);

    await tx.integration.append(auction, decision.accepted);
    if (release)
      await tx.notifications.record({
        kind: "OUTBID",
        auctionId,
        orgId: release.orgId,
        eventId,
        version: auction.state.version,
      });

    return {
      auctionId,
      bidId,
      amountMinor,
      ordinal,
      version: auction.state.version,
      acceptedAt: new Date(decision.acceptedAt).toISOString(),
      endsAt: new Date(decision.endsAt).toISOString(),
      nextMinAmountMinor: decision.nextMinimum?.toString() ?? null,
    };
  }
}

export class InsufficientFunds extends Error {
  readonly code = "INSUFFICIENT_FUNDS";

  constructor() {
    super("Недостаточно доступных средств");
  }
}
