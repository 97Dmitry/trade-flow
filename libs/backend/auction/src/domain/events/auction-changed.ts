import type { AuctionStatus } from "../auction-state";
import type { Price } from "../value-objects/price";
import type { AuctionClosed } from "./auction-closed";
import type { BidAccepted } from "./bid-accepted";

export type Change = BidAccepted | AuctionClosed | Readonly<{ reason: "PUBLISHED" | "CANCELLED" }>;

export type AuctionChanged = Change &
  Readonly<{
    auctionId: string;
    version: number;
    occurredAt: number;
    status: AuctionStatus;
    bidCount: number;
    endsAt: number;
    price: Price;
  }>;
