import type { StatementFilters } from "@/entities/wallet";
import type { Api } from "@/shared/api";

export function exportStatement(api: Api, query: StatementFilters) {
  return api("get", "/wallet/entries.csv", { query });
}
