import type { Api } from "@/shared/api";
import { minor } from "@/shared/lib/money";
import { catalogParams } from "./catalog-params";

type CatalogRequests = ReturnType<typeof catalogQueries>;
export type CatalogSnapshot = {
  userId: string;
  orgId: string;
  categories: Awaited<ReturnType<CatalogRequests["categories"]["queryFn"]>>;
  lots: Awaited<ReturnType<CatalogRequests["lots"]["queryFn"]>> | null | undefined;
};

export function catalogQueries(api: Api, query: string, userId: string, orgId: string) {
  const filters = catalogParams(query, minor);

  return {
    invalid: filters === null,
    categories: {
      queryKey: ["categories", userId, orgId],
      queryFn: ({ signal }: { signal: AbortSignal }) => api("get", "/categories", { signal }),
    },
    lots: {
      queryKey: ["market", userId, orgId, filters],
      queryFn: ({ signal }: { signal: AbortSignal }) => {
        if (!filters) throw new Error("Проверьте диапазон цен");

        return api("get", "/auctions", { signal, query: filters });
      },
    },
  };
}
