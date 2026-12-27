import { useQuery } from "@tanstack/react-query";
import type { Api } from "@/shared/api";

export type ReportPeriod = { from?: string; to?: string };

export function useSummary(api: Api, userId: string, orgId: string, query: ReportPeriod) {
  return useQuery({
    queryKey: ["report", userId, orgId, query],
    gcTime: 0,
    refetchOnWindowFocus: true,
    queryFn: ({ signal }) => api("get", "/reports/summary", { signal, query }),
  });
}
