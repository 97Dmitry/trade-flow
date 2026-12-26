export type PlaceBidCommand = Readonly<{
  auctionId: string;
  amountMinor: string;
  idempotencyKey: string;
  orgId: string;
  actorId: string;
  requestId?: string;
}>;
