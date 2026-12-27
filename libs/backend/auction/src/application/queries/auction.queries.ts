import type {
  AuctionOrg,
  AuctionReader,
  BidHistoryQuery,
  ListAuctionsQuery,
} from "../ports/auction-reader.port";
import { AuctionNotFound } from "../ports/auction-transaction.port";

export function canManage(org: AuctionOrg) {
  return org.role === "OWNER" || org.role === "MANAGER";
}

export class AuctionQueries {
  constructor(private readonly reader: AuctionReader) {}

  categories() {
    return this.reader.categories();
  }

  isPublished(id: string) {
    return this.reader.isPublished(id);
  }

  catalogTime() {
    return this.reader.catalogTime();
  }

  hydrate(ids: string[], query: ListAuctionsQuery, cutAt: Date, actorId: string, org: AuctionOrg) {
    return this.reader.hydrate(ids, query, cutAt, actorId, org);
  }

  listAuctions(query: ListAuctionsQuery, cutAt?: Date) {
    return this.reader.listAuctions(query, cutAt);
  }

  async history(id: string, actorId: string, org: AuctionOrg, query: BidHistoryQuery) {
    const page = await this.reader.history(id, actorId, org, query);
    if (!page) throw new AuctionNotFound();

    return page;
  }

  async details(id: string, actorId: string, org: AuctionOrg) {
    const snapshot = await this.reader.details(id, actorId, org);
    if (!snapshot) throw new AuctionNotFound();

    const { card, isSeller, sellerMember, participated, leading, bids } = snapshot;
    const manage = isSeller && canManage(org);
    const participation: "WON" | "LOST" | "LEADING" | "OUTBID" | null = !participated
      ? null
      : card.status === "SOLD"
        ? leading
          ? "WON"
          : "LOST"
        : leading
          ? "LEADING"
          : "OUTBID";

    return {
      ...card,
      isSeller,
      isLeading: leading && card.status === "PUBLISHED",
      participation,
      canBid:
        !sellerMember &&
        !leading &&
        ["OWNER", "TRADER"].includes(org.role) &&
        card.phase === "LIVE" &&
        card.nextMinAmountMinor !== null,
      canEdit: manage && card.status === "DRAFT",
      canCancel: manage && !card.bidCount && ["DRAFT", "LIVE", "SCHEDULED"].includes(card.phase),
      bids,
    };
  }
}
