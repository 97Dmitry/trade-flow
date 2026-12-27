import { phaseAt } from "./auction-phase";
import type { AuctionState, Terms } from "./auction-state";
import type { Leader } from "./entities/bid";
import { AuctionRejection } from "./errors/auction-rejection";
import type { AuctionChanged, Change } from "./events/auction-changed";
import { checkAdmission, checkOffer, minimum } from "./policies/bidding.policy";
import { extendedDeadline } from "./policies/extension.policy";
import { auctionPeriod } from "./value-objects/auction-period";
import { validateBidStep } from "./value-objects/bid-step";
import type { Price } from "./value-objects/price";

function length(value: string, min: number, max: number) {
  if (typeof value !== "string") return false;

  const size = [...value.trim()].length;

  return size >= min && size <= max;
}

// Только условия продажи. Статус, лидер и версия не являются полями редактирования.
function saleTerms(fields: Partial<Terms>, previous: Terms): Terms {
  const terms = {
    title: fields.title === undefined ? previous.title : fields.title,
    description: fields.description === undefined ? previous.description : fields.description,
    categoryId: fields.categoryId === undefined ? previous.categoryId : fields.categoryId,
    city: fields.city === undefined ? previous.city : fields.city,
    quantity: fields.quantity === undefined ? previous.quantity : fields.quantity,
    unit: fields.unit === undefined ? previous.unit : fields.unit,
    start: fields.start === undefined ? previous.start : fields.start,
    step: fields.step === undefined ? previous.step : fields.step,
    durationSeconds:
      fields.durationSeconds === undefined ? previous.durationSeconds : fields.durationSeconds,
    startsAt: fields.startsAt === undefined ? previous.startsAt : fields.startsAt,
  };

  validateTerms(terms);

  return terms;
}

function validateTerms(terms: Terms) {
  const { title, description, city, unit, quantity, durationSeconds, startsAt } = terms;
  if (
    !length(title, 5, 140) ||
    (description !== null && !length(description, 20, 5000)) ||
    (city !== null && !length(city, 2, 80)) ||
    (unit !== null && !length(unit, 1, 20)) ||
    (quantity !== null && (!Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000)) ||
    (durationSeconds !== null &&
      (!Number.isInteger(durationSeconds) || durationSeconds < 120 || durationSeconds > 604800)) ||
    (startsAt !== null && !Number.isSafeInteger(startsAt))
  )
    throw new AuctionRejection("INVALID_FIELDS", "Проверьте параметры лота");
}

/** Корень агрегата. Команда возвращает новое состояние; отказ оставляет исходное без изменений. */
export class AuctionAggregate {
  private constructor(
    readonly state: AuctionState,
    readonly event: AuctionChanged | null = null,
  ) {
    Object.freeze(state);
    if (event) Object.freeze(event);
    Object.freeze(this);
  }

  static draft(
    id: string,
    sellerOrgId: string,
    creatorId: string,
    fields: Partial<Terms> & { title: string },
  ) {
    const terms = saleTerms(fields, {
      title: fields.title,
      description: null,
      categoryId: null,
      city: null,
      quantity: null,
      unit: null,
      start: null,
      step: null,
      durationSeconds: null,
      startsAt: null,
    });

    return new AuctionAggregate({
      ...terms,
      id,
      sellerOrgId,
      creatorId,
      status: "DRAFT",
      version: 1,
      publishedAt: null,
      initialEndsAt: null,
      endsAt: null,
      hardEndsAt: null,
      settledAt: null,
      cancellationReason: null,
      leadingBidId: null,
      bidCount: 0,
    });
  }

  static restore(state: AuctionState) {
    if ((state.leadingBidId === null) !== (state.bidCount === 0))
      throw new Error("Auction: inconsistent bid count");

    return new AuctionAggregate({ ...state });
  }

  get id() {
    return this.state.id;
  }

  private transition(
    changes: Partial<AuctionState>,
    signal?: Change & { at: number; price?: Price },
  ) {
    const next = { ...this.state, ...changes, version: this.state.version + 1 };
    if (!signal) return new AuctionAggregate(next);

    const { at, price = next.start, ...change } = signal;
    if (!price || next.endsAt === null) throw new Error("Incomplete public event");

    return new AuctionAggregate(next, {
      ...change,
      auctionId: next.id,
      version: next.version,
      occurredAt: at,
      bidCount: next.bidCount,
      status: next.status,
      endsAt: next.endsAt,
      price,
    });
  }

  private expect(version: number, draftOnly = true) {
    if (version !== this.state.version)
      throw new AuctionRejection("VERSION_CONFLICT", "Версия лота изменилась", {
        version: this.state.version,
      });
    if (draftOnly && this.state.status !== "DRAFT")
      throw new AuctionRejection("INVALID_TRANSITION", "Лот уже опубликован или отменён");
  }

  edit(version: number, fields: Partial<Terms>) {
    this.expect(version);

    return this.transition(saleTerms(fields, this.state));
  }

  publish(version: number, now: number) {
    this.expect(version);
    const a = this.state;

    validateTerms(a);
    if (
      !a.description ||
      !a.categoryId ||
      !a.city ||
      !a.unit ||
      !a.quantity ||
      !a.start ||
      !a.step ||
      !a.durationSeconds
    )
      throw new AuctionRejection("INVALID_TRANSITION", "Заполните все поля лота");
    validateBidStep(a.start, a.step);

    return this.transition(
      {
        status: "PUBLISHED",
        publishedAt: now,
        ...auctionPeriod(a.startsAt, a.durationSeconds, now),
      },
      { reason: "PUBLISHED", at: now },
    );
  }

  cancel(version: number, reason: string, now: number) {
    this.expect(version, false);
    const a = this.state;
    if (a.status !== "DRAFT" && a.status !== "PUBLISHED")
      throw new AuctionRejection("INVALID_TRANSITION", "Лот уже закрыт");
    if (phaseAt(a.status, a.startsAt, a.endsAt, now) === "SETTLING")
      throw new AuctionRejection("BIDDING_CLOSED", "Торги закончились");
    if (a.bidCount) throw new AuctionRejection("HAS_BIDS", "Есть принятые ставки");
    if (!length(reason, 5, 500))
      throw new AuctionRejection("INVALID_FIELDS", "Укажите причину отмены");

    return this.transition(
      { status: "CANCELLED", cancellationReason: reason },
      a.publishedAt === null ? undefined : { reason: "CANCELLED", at: now },
    );
  }

  private checkLeader(leader: Leader | null) {
    const { leadingBidId, bidCount, sellerOrgId } = this.state;
    if (
      (leader?.bidId ?? null) !== leadingBidId ||
      (leader && (leader.ordinal !== bidCount || leader.orgId === sellerOrgId))
    )
      throw new Error("Auction: inconsistent leader");
  }

  assertBiddingOpen() {
    if (this.state.status !== "PUBLISHED")
      throw new AuctionRejection("BIDDING_CLOSED", "Приём ставок завершён");
  }

  placeBid(bid: { id: string; orgId: string; price: Price }, leader: Leader | null, now: number) {
    const a = this.state;

    checkAdmission(a, bid.orgId, now);
    this.checkLeader(leader);
    if (!a.start || !a.step || a.endsAt === null || a.hardEndsAt === null)
      throw new Error("Incomplete published auction");
    checkOffer(bid, leader, a.start, a.step, a.version);
    const endsAt = extendedDeadline(a.endsAt, a.hardEndsAt, now);
    const accepted: Leader = Object.freeze({
      bidId: bid.id,
      orgId: bid.orgId,
      price: bid.price,
      ordinal: a.bidCount + 1,
    });
    const auction = this.transition(
      { leadingBidId: bid.id, bidCount: accepted.ordinal, endsAt },
      { reason: "BID_ACCEPTED", at: now, price: bid.price, previousEndsAt: a.endsAt },
    );

    return {
      auction,
      accepted,
      release: leader,
      previousEndsAt: a.endsAt,
      endsAt,
      acceptedAt: now,
      nextMinimum: minimum(a.start, a.step, bid.price),
    };
  }

  close(leader: Leader | null, now: number) {
    const a = this.state;
    if (phaseAt(a.status, a.startsAt, a.endsAt, now) !== "SETTLING" || a.endsAt === null)
      return null;
    this.checkLeader(leader);
    const outcome: "SOLD" | "UNSOLD" = leader ? "SOLD" : "UNSOLD";
    const auction = this.transition(
      { status: outcome, settledAt: now },
      { reason: outcome, at: now, price: leader?.price },
    );

    return { auction, outcome, winner: leader, settledAt: now, lagMs: now - a.endsAt };
  }
}

export type AcceptedBid = ReturnType<AuctionAggregate["placeBid"]>;
export type Settlement = NonNullable<ReturnType<AuctionAggregate["close"]>>;
