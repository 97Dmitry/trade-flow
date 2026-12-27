import type { QueryClient } from "@tanstack/react-query";
import { ApiError, type Api, type Schema } from "@/shared/api";
import { minor } from "@/shared/lib";
import { catalogParams } from "./catalog-params";

type CatalogRequests = ReturnType<typeof catalogQueries>;

const refreshOnReturn = {
  refetchOnReconnect: "always",
  refetchOnWindowFocus: "always",
} as const;

export function restartReason(error: unknown) {
  if (!(error instanceof ApiError) || error.status !== 409) return;

  const { code } = error.data;
  if (code === "SEARCH_CURSOR_EXPIRED" || code === "SEARCH_RESTART_REQUIRED") return code;
}

export type CatalogSnapshot = {
  userId: string;
  orgId: string;
  categories: Awaited<ReturnType<CatalogRequests["categories"]["queryFn"]>>;
  lots: Awaited<ReturnType<CatalogRequests["lots"]["queryFn"]>> | null | undefined;
  restart?: ReturnType<typeof restartReason>;
};

export function catalogQueries(api: Api, query: string, userId: string, orgId: string) {
  const filters = catalogParams(query, minor);
  const queryKey = ["market", userId, orgId, filters];

  return {
    invalid: filters === null,
    categories: {
      ...refreshOnReturn,
      queryKey: ["categories", userId, orgId],
      queryFn: ({ signal }: { signal: AbortSignal }) => api("get", "/categories", { signal }),
    },
    lots: {
      ...refreshOnReturn,
      retry: false,
      queryKey,
      queryFn: async ({ signal, client }: { signal: AbortSignal; client: QueryClient }) => {
        if (!filters) throw new Error("Проверьте диапазон цен");

        const page = client.getQueryData<Schema["Catalog"]>(queryKey);
        if (!page) return api("get", "/auctions", { signal, query: filters });
        if (!page.items.length) return page;

        // Повторная авторизация и проверка карточек не открывают новый снимок.
        const visibleIds = page.items.map(({ id }) => id).join(",");
        const updated = await api("get", "/auctions", {
          signal,
          query: { ...filters, cursor: undefined, visibleIds },
        });

        signal.throwIfAborted();
        const byId = new Map(updated.items.map((item) => [item.id, item]));
        const items = page.items.flatMap(({ id }) => byId.get(id) ?? []);

        return { ...page, items };
      },
    },
  };
}
