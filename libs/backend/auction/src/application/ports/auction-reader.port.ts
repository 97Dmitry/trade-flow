import type { AuctionCard } from "../queries/auction-card";

export type AuctionOrg = { id: string; role: string };
export type BidHistoryQuery = { cursor?: string; limit?: number };
export type ListAuctionsQuery = BidHistoryQuery & {
  q?: string;
  category?: string;
  city?: string;
  phase?: "SCHEDULED" | "LIVE" | "SETTLING";
  minPriceMinor?: string;
  maxPriceMinor?: string;
  sort?: "ending_soon" | "newest" | "price_asc" | "price_desc" | "relevance";
};

export type AuctionPage<T> = { items: T[]; nextCursor: string | null };
export type PublicBid = {
  id: string;
  ordinal: number;
  amountMinor: string;
  acceptedAt: Date;
  alias: string;
  isMine: boolean;
};
export type AuctionSnapshot = {
  card: AuctionCard;
  isSeller: boolean;
  sellerMember: boolean;
  participated: boolean;
  leading: boolean;
  bids: AuctionPage<PublicBid>;
};

export abstract class AuctionReader {
  abstract categories(): Promise<{ id: string; code: string; label: string }[]>;
  abstract isPublished(id: string): Promise<boolean>;
  abstract details(id: string, actorId: string, org: AuctionOrg): Promise<AuctionSnapshot | null>;
  abstract history(
    id: string,
    actorId: string,
    org: AuctionOrg,
    query: BidHistoryQuery,
  ): Promise<AuctionPage<PublicBid> | null>;
  abstract catalogTime(): Promise<Date>;
  abstract hydrate(
    ids: string[],
    query: ListAuctionsQuery,
    cutAt: Date,
    actorId: string,
    org: AuctionOrg,
  ): Promise<AuctionCard[]>;
  abstract listAuctions(query: ListAuctionsQuery, cutAt?: Date): Promise<AuctionPage<AuctionCard>>;
}
