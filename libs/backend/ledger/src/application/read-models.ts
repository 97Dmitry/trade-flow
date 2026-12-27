import type { JournalKind, Money } from "../domain";

export type GetWalletRDO = {
  currency: Money["currency"];
  version: string;
  availableMinor: string;
  heldMinor: string;
  totalMinor: string;
};

type Results<T> = { items: T[]; nextCursor: string | null };
export type GetHoldsRDO = Results<{
  id: string;
  auctionId: string;
  amountMinor: string;
  createdAt: Date;
}>;
export type GetEntriesRDO = Results<{
  id: string;
  transactionId: string;
  auctionId: string | null;
  kind: JournalKind;
  account: "AVAILABLE" | "HELD";
  signedAmountMinor: string;
  createdAt: Date;
}>;
