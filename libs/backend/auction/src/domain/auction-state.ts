import type { Price } from './value-objects/price';

export type AuctionStatus = 'DRAFT' | 'PUBLISHED' | 'SOLD' | 'UNSOLD' | 'CANCELLED';

export type Terms = {
  title: string;
  description: string | null;
  categoryId: string | null;
  city: string | null;
  quantity: number | null;
  unit: string | null;
  start: Price | null;
  step: Price | null;
  durationSeconds: number | null;
  startsAt: number | null;
};

export type AuctionState = Readonly<
  Terms & {
    id: string;
    sellerOrgId: string;
    creatorId: string;
    version: number;
    status: AuctionStatus;
    publishedAt: number | null;
    initialEndsAt: number | null;
    endsAt: number | null;
    hardEndsAt: number | null;
    settledAt: number | null;
    cancellationReason: string | null;
    leadingBidId: string | null;
    bidCount: number;
  }
>;
