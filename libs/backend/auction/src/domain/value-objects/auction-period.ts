import { AuctionRejection } from "../errors/auction-rejection";

export function auctionPeriod(start: number | null, durationSeconds: number, now: number) {
  const startsAt = start ?? now;
  if (startsAt < now || startsAt > now + 30 * 86_400_000)
    throw new AuctionRejection("INVALID_SCHEDULE", "Укажите начало в ближайшие 30 суток");

  const endsAt = startsAt + durationSeconds * 1000;

  return { startsAt, initialEndsAt: endsAt, endsAt, hardEndsAt: endsAt + 600_000 };
}
