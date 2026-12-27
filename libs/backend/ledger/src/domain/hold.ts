import { Posting, type Payment, type Reservation } from "./posting";

export type HoldStatus = "ACTIVE" | "RELEASED" | "CAPTURED";
export type Leader = Omit<Reservation, "auctionId">;
export type ActiveHold = Leader & { id: string; walletId: string };
export type Wallet = { id: string; available: bigint };

export class HoldInvariantError extends Error {
  readonly code = "FIN-03";

  constructor(reason: string) {
    super(`FIN-03: ${reason}`);
  }
}

export function verifyHold(leader: Leader | null, hold: ActiveHold | null, wallet?: Wallet) {
  if (!leader && !hold) return;
  if (
    !leader ||
    !hold ||
    hold.bidId !== leader.bidId ||
    hold.orgId !== leader.orgId ||
    hold.amountMinor !== leader.amountMinor ||
    hold.walletId !== wallet?.id
  )
    throw new HoldInvariantError("active hold does not match leader");
}

export function replacement(wallet: Wallet, previous: ActiveHold | null, next: Reservation) {
  const hold = Posting.hold(next);
  if (previous?.orgId === next.orgId || hold.entries[1].amount > wallet.available)
    throw new HoldInvariantError("invalid reservation");

  return {
    release: previous && Posting.release({ ...previous, auctionId: next.auctionId }),
    hold,
  };
}

export function settlement(hold: ActiveHold | null, payment: Payment) {
  if (!hold || hold.orgId !== payment.buyerOrgId || hold.amountMinor !== payment.amountMinor)
    throw new HoldInvariantError("settlement does not match active hold");

  return { holdId: hold.id, posting: Posting.settle(payment) };
}
