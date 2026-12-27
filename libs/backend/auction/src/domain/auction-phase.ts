import type { AuctionStatus } from "./auction-state";

export type Phase = Exclude<AuctionStatus, "PUBLISHED"> | "SCHEDULED" | "LIVE" | "SETTLING";

// Все моменты — миллисекунды UTC. Решение использует единственный момент, переданный командой.
export function phaseAt(
  status: AuctionStatus,
  startsAt: number | null,
  endsAt: number | null,
  now: number,
): Phase {
  if (status !== "PUBLISHED") return status;
  if (startsAt === null || endsAt === null) throw new Error("Incomplete published auction");
  if (now < startsAt) return "SCHEDULED";

  return now < endsAt ? "LIVE" : "SETTLING";
}
