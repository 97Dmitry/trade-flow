import { AuctionEntity } from '../entities/auction.entity';
import { minimum } from '../domain/bidding';
export function project(a: AuctionEntity, t: Date, price?: string | null) {
  return {
    id: a.id,
    title: a.title,
    description: a.description,
    categoryId: a.category_id,
    city: a.city,
    quantity: a.quantity,
    unit: a.unit,
    startMinor: a.start_minor,
    stepMinor: a.step_minor,
    durationSeconds: a.duration_seconds,
    status: a.status,
    version: a.version,
    publishedAt: a.published_at,
    startsAt: a.starts_at,
    initialEndsAt: a.initial_ends_at,
    endsAt: a.ends_at,
    hardEndsAt: a.hard_ends_at,
    cancellationReason: a.cancellation_reason,
    settledAt: a.settled_at,
    serverTime: t,
    bidCount: a.bid_count,
    phase: AuctionEntity.getPhase(a.status, a.starts_at, a.ends_at, t),
    amountMinor: price ?? a.start_minor,
    nextMinAmountMinor:
      a.status === 'PUBLISHED' && a.start_minor && a.step_minor
        ? minimum(a.start_minor, a.step_minor, price ?? undefined)
        : null,
  };
}
