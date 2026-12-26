/** Снимок решения на момент принятия. Повтор не зависит от дальнейших торгов. */
export type BidReceipt = Readonly<{
  auctionId: string;
  bidId: string;
  amountMinor: string;
  ordinal: number;
  version: number;
  acceptedAt: string;
  endsAt: string;
  nextMinAmountMinor: string | null;
}>;
