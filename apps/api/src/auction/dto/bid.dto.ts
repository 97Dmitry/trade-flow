export interface PlaceBidInputDTO {
  auctionId: string;
  amountMinor: string;
  idempotencyKey: string;
  orgId: string;
  actorId: string;
  requestId?: string;
}
