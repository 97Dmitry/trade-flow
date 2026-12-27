import { phaseAt } from "../auction-phase";
import type { AuctionState } from "../auction-state";
import type { Leader } from "../entities/bid";
import type { Price } from "../value-objects/price";
import { AuctionRejection } from "../errors/auction-rejection";

export function minimum(start: Price, step: Price, current?: Price): Price | null {
  return current ? current.raiseBy(step) : start;
}

export function checkAdmission(a: AuctionState, orgId: string, now: number) {
  if (orgId === a.sellerOrgId)
    throw new AuctionRejection("OWN_AUCTION", "Нельзя ставить на собственный лот");

  const phase = phaseAt(a.status, a.startsAt, a.endsAt, now);
  if (phase === "SCHEDULED") throw new AuctionRejection("NOT_STARTED", "Торги ещё не начались");
  if (phase !== "LIVE") throw new AuctionRejection("BIDDING_CLOSED", "Приём ставок завершён");
}

export function checkOffer(
  bid: { orgId: string; price: Price },
  leader: Leader | null,
  start: Price,
  step: Price,
  version: number,
) {
  if (leader?.orgId === bid.orgId)
    throw new AuctionRejection("ALREADY_LEADING", "Ваша компания уже лидирует");

  const min = minimum(start, step, leader?.price);
  if (!min) throw new AuctionRejection("PRICE_LIMIT_REACHED", "Достигнут предел цены");
  if (bid.price.minor < min.minor)
    throw new AuctionRejection("BID_TOO_LOW", "Ставка ниже минимума", {
      version,
      nextMinAmountMinor: min.toString(),
    });
}
