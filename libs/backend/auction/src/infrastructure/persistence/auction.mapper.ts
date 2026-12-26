import type { AuctionState } from '../../domain';
import { Price } from '../../domain';
import type { AuctionEntity } from './entities/auction.orm-entity';

export function auctionState(row: AuctionEntity): AuctionState {
  return {
    id: row.id,
    sellerOrgId: row.seller_org_id,
    creatorId: row.creator_id,
    title: row.title,
    description: row.description,
    categoryId: row.category_id,
    city: row.city,
    quantity: row.quantity,
    unit: row.unit,
    start: row.start_minor === null ? null : Price.parse(row.start_minor),
    step: row.step_minor === null ? null : Price.parse(row.step_minor),
    durationSeconds: row.duration_seconds,
    status: row.status,
    version: row.version,
    publishedAt: row.published_at?.getTime() ?? null,
    startsAt: row.starts_at?.getTime() ?? null,
    initialEndsAt: row.initial_ends_at?.getTime() ?? null,
    endsAt: row.ends_at?.getTime() ?? null,
    hardEndsAt: row.hard_ends_at?.getTime() ?? null,
    settledAt: row.settled_at?.getTime() ?? null,
    cancellationReason: row.cancellation_reason,
    leadingBidId: row.leading_bid_id,
    bidCount: row.bid_count,
  };
}

export function date(ms: number | null) {
  return ms === null ? null : new Date(ms);
}

export function draftFields(a: AuctionState) {
  return {
    title: a.title,
    description: a.description,
    category_id: a.categoryId,
    city: a.city,
    quantity: a.quantity,
    unit: a.unit,
    start_minor: a.start?.toString() ?? null,
    step_minor: a.step?.toString() ?? null,
    duration_seconds: a.durationSeconds,
    starts_at: date(a.startsAt),
  };
}
