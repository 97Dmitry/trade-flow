import { minimum, phaseAt, Price, type AuctionState } from "../../domain";

function date(ms: number | null) {
  return ms === null ? null : new Date(ms);
}

export function project(a: AuctionState, t: Date, price?: string | null) {
  const startMinor = a.start?.toString() ?? null;

  return {
    id: a.id,
    title: a.title,
    description: a.description,
    categoryId: a.categoryId,
    city: a.city,
    quantity: a.quantity,
    unit: a.unit,
    startMinor,
    stepMinor: a.step?.toString() ?? null,
    durationSeconds: a.durationSeconds,
    status: a.status,
    version: a.version,
    publishedAt: date(a.publishedAt),
    startsAt: date(a.startsAt),
    initialEndsAt: date(a.initialEndsAt),
    endsAt: date(a.endsAt),
    hardEndsAt: date(a.hardEndsAt),
    cancellationReason: a.cancellationReason,
    settledAt: date(a.settledAt),
    serverTime: t,
    bidCount: a.bidCount,
    phase: phaseAt(a.status, a.startsAt, a.endsAt, t.getTime()),
    amountMinor: price ?? startMinor,
    nextMinAmountMinor:
      a.status === "PUBLISHED" && a.start && a.step
        ? (minimum(a.start, a.step, price ? Price.parse(price) : undefined)?.toString() ?? null)
        : null,
  };
}

export type AuctionCard = ReturnType<typeof project> & {
  sellerName: string;
  category: string | null;
};
