export type Deal = {
  auctionId: string;
  counterparty: string;
  amountMinor: string;
  settledAt: string;
  transactionId: string | null;
};

export interface DealReader {
  deal(orgId: string, auctionId: string, showTransaction: boolean): Promise<Deal | null>;
}

export class GetDeal {
  private readonly reader: DealReader;

  constructor(reader: DealReader) {
    this.reader = reader;
  }

  execute(org: { id: string; role: string }, auctionId: string): Promise<Deal | null> {
    return this.reader.deal(org.id, auctionId, org.role === "OWNER");
  }
}
