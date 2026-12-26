/** false — нет кандидата или срок сдвинулся до принятия решения. */
export type SettlementResult =
  | false
  | {
      auctionId: string;
      outcome: 'SOLD' | 'UNSOLD';
      lagMs: number;
    };
