import { AuctionRejection } from "../errors/auction-rejection";

/** Цена всей партии в копейках. Превышение верхней границы завершает рост цены. */
export class Price {
  private static readonly maximum = 100_000_000_000_000n;

  private constructor(readonly minor: bigint) {
    Object.freeze(this);
  }

  static parse(value: unknown): Price {
    if (
      typeof value !== "string" ||
      !/^[1-9]\d{0,14}$/.test(value) ||
      BigInt(value) > Price.maximum
    )
      throw new AuctionRejection("INVALID_PRICE", "Недопустимая сумма");

    return new Price(BigInt(value));
  }

  raiseBy(step: Price): Price | null {
    const sum = this.minor + step.minor;

    return sum > Price.maximum ? null : new Price(sum);
  }

  toString() {
    return this.minor.toString();
  }
}
