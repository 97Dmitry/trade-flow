import type { Period } from "@tradeflow/platform";

type Totals = { count: number; sumMinor: string };
export type ReportSummary = {
  orgId: string;
  period: { from: string | null; to: string | null };
  sales: Totals;
  purchases: Totals;
  winRatePercent: number | null;
  activeHoldsMinor: string;
};

export interface SummaryReader {
  summary(orgId: string, filters: Period): Promise<ReportSummary>;
}

export class ReportQueries {
  constructor(private readonly reader: SummaryReader) {}

  summary(orgId: string, filters: Period): Promise<ReportSummary> {
    return this.reader.summary(orgId, filters);
  }
}
