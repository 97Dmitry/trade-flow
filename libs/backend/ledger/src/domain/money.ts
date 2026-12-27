// Ограничение int8 относится к хранимой сумме. Лимит цены проверяет аукцион.
export class Money {
  static readonly currency = "RUB";
  readonly currency = Money.currency;

  private constructor(readonly minor: bigint) {}

  static balance(value: string, currency: string) {
    if (
      currency !== Money.currency ||
      typeof value !== "string" ||
      !/^(0|[1-9]\d{0,18})$/.test(value)
    )
      throw new Error("Invalid RUB amount");

    const minor = BigInt(value);
    if (minor > 9223372036854775807n) throw new Error("Amount exceeds int8");

    return new Money(minor);
  }

  static positive(value: string) {
    const amount = Money.balance(value, Money.currency);
    if (!amount.minor) throw new Error("Invalid posting amount");

    return amount;
  }

  debit() {
    return -this.minor;
  }
}
