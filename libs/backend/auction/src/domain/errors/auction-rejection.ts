export type RejectionCode =
  | "INVALID_PRICE"
  | "INVALID_FIELDS"
  | "INVALID_TRANSITION"
  | "INVALID_SCHEDULE"
  | "VERSION_CONFLICT"
  | "HAS_BIDS"
  | "OWN_AUCTION"
  | "BIDDING_CLOSED"
  | "NOT_STARTED"
  | "ALREADY_LEADING"
  | "PRICE_LIMIT_REACHED"
  | "BID_TOO_LOW";

/** Ожидаемый отказ в команде. Нарушения целостности данных должны прерывать транзакцию. */
export class AuctionRejection extends Error {
  constructor(
    readonly code: RejectionCode,
    message: string,
    readonly details?: { version: number; nextMinAmountMinor?: string },
  ) {
    super(message);
  }
}
