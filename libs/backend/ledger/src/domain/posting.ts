import { Money } from "./money";

export type JournalKind = "DEMO_CREDIT" | "HOLD" | "RELEASE" | "SETTLE";
type Account =
  | { type: "ISSUANCE"; ownerId: null }
  | { type: "AVAILABLE" | "HELD"; ownerId: string };
export type LedgerAccountType = Account["type"];
type Entry = Readonly<Account & { amount: bigint }>;
export type Reservation = { auctionId: string; bidId: string; orgId: string; amountMinor: string };
export type Payment = {
  auctionId: string;
  buyerOrgId: string;
  sellerOrgId: string;
  amountMinor: string;
};

/** Одна хозяйственная операция всегда создаёт пару противоположных записей в рублях. */
export class Posting {
  readonly entries: readonly [Entry, Entry];

  private constructor(
    readonly kind: JournalKind,
    readonly businessRef: string,
    readonly auctionId: string | null,
    amountMinor: string,
    from: Account,
    to: Account,
  ) {
    const amount = Money.positive(amountMinor);
    if (
      !businessRef ||
      (kind !== "DEMO_CREDIT" && !auctionId) ||
      (from.type !== "ISSUANCE" && !from.ownerId) ||
      !to.ownerId
    )
      throw new Error("Missing posting reference");
    this.entries = Object.freeze([
      Object.freeze({ ...from, amount: amount.debit() }),
      Object.freeze({ ...to, amount: amount.minor }),
    ] as const);
    Object.freeze(this);
  }

  static issue(orgId: string, issuance: string, amountMinor: string) {
    if (!issuance) throw new Error("Missing issuance reference");

    return new Posting(
      "DEMO_CREDIT",
      `${issuance}:${orgId}`,
      null,
      amountMinor,
      { type: "ISSUANCE", ownerId: null },
      { type: "AVAILABLE", ownerId: orgId },
    );
  }

  static hold({ auctionId, bidId, orgId, amountMinor }: Reservation) {
    return new Posting(
      "HOLD",
      bidId,
      auctionId,
      amountMinor,
      { type: "AVAILABLE", ownerId: orgId },
      { type: "HELD", ownerId: orgId },
    );
  }

  static release({ auctionId, bidId, orgId, amountMinor }: Reservation) {
    return new Posting(
      "RELEASE",
      bidId,
      auctionId,
      amountMinor,
      { type: "HELD", ownerId: orgId },
      { type: "AVAILABLE", ownerId: orgId },
    );
  }

  static settle({ auctionId, buyerOrgId, sellerOrgId, amountMinor }: Payment) {
    if (buyerOrgId === sellerOrgId) throw new Error("Invalid settlement");

    return new Posting(
      "SETTLE",
      auctionId,
      auctionId,
      amountMinor,
      { type: "HELD", ownerId: buyerOrgId },
      { type: "AVAILABLE", ownerId: sellerOrgId },
    );
  }
}
