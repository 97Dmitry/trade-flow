import { AuctionRejection } from "../errors/auction-rejection";
import type { Price } from "./price";

export function validateBidStep(start: Price, step: Price) {
  if (!start.raiseBy(step))
    throw new AuctionRejection("PRICE_LIMIT_REACHED", "Цена с шагом превышает лимит");
}
