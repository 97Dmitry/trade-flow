import { useQuery } from "@tanstack/react-query";
import type { Api, Schema } from "@/shared/api";

export type AnalyticsPeriod = { from: string; to: string };
type Context = { api: Api; user: { id: string }; org: { id: string } };
type Options = { side: "buy" | "sell"; bucket: "day" | "month"; groupBy: "none" | "category" };

function scope(c: Context, name: string, ...args: unknown[]) {
  return {
    queryKey: [name, c.user.id, c.org.id, ...args],
    gcTime: 0,
    refetchOnWindowFocus: "always" as const,
  };
}

export function useAnalytics(
  c: Context,
  query: AnalyticsPeriod,
  initialData?: Schema["AnalyticsSummary"],
) {
  return useQuery({
    ...scope(c, "analytics", query),
    initialData,
    staleTime: 15000,
    queryFn: ({ signal }) => c.api("get", "/analytics/summary", { query, signal }),
  });
}

export function useTurnover(c: Context, query: AnalyticsPeriod & Options) {
  return useQuery({
    ...scope(c, "turnover", query),
    queryFn: ({ signal }) => c.api("get", "/analytics/turnover", { query, signal }),
  });
}

export function useActivity(c: Context, query: AnalyticsPeriod) {
  return useQuery({
    ...scope(c, "activity", query),
    queryFn: ({ signal }) => c.api("get", "/analytics/activity", { query, signal }),
  });
}

export function usePrices(c: Context, id: string, cursor?: string) {
  return useQuery({
    ...scope(c, "prices", id, cursor),
    queryFn: ({ signal }) =>
      c.api("get", "/analytics/auctions/{id}/price-history", {
        params: { id },
        query: { cursor, limit: 25 },
        signal,
      }),
  });
}
