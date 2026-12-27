import type { AuctionAggregate, AcceptedBid, Leader, Settlement } from "../../domain";

export interface AuctionRepository {
  lock(id: string): Promise<AuctionAggregate | null>;
  lockNextDue(): Promise<AuctionAggregate | null>;
  leader(auction: AuctionAggregate): Promise<Leader | null>;
  hasCategory(id: string): Promise<boolean>;
  recordBid(bid: AcceptedBid, actorId: string): Promise<void>;
  save(lot: AuctionAggregate): Promise<void>;
  recordDeal(result: Settlement, transactionId: string): Promise<void>;
  retry(auctionId: string, reason: string, delayMs: number): Promise<void>;
}
