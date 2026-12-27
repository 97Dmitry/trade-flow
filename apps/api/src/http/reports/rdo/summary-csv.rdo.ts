import type { paths } from "@tradeflow/contracts";

export type SummaryCsvRDO =
  paths["/reports/summary.csv"]["get"]["responses"][200]["content"]["text/csv"];
