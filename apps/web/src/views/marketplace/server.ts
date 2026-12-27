import "server-only";
import { QueryClient } from "@tanstack/react-query";
import { ApiError, type Api } from "@/shared/api";
import { catalogQueries, restartReason, type CatalogSnapshot } from "./model/catalog-queries";

export { catalogLocation } from "./model/catalog-params";

export async function loadMarketplace(
  api: Api,
  query: string,
  userId: string,
): Promise<CatalogSnapshot> {
  const orgId = new URLSearchParams(query).get("org");
  if (!orgId) throw new Error("Не выбрана компания");

  // Серверный кеш живёт только в рамках одного авторизованного запроса.
  const cache = new QueryClient();
  const requests = catalogQueries(api, query, userId, orgId);
  let restart: ReturnType<typeof restartReason>;
  const [categories, lots] = await Promise.all([
    cache.fetchQuery(requests.categories),
    requests.invalid
      ? undefined
      : cache.fetchQuery(requests.lots).catch((error: unknown) => {
          if (error instanceof ApiError && error.status === 400) return null;
          restart = restartReason(error);
          if (restart) return null;
          throw error;
        }),
  ]);

  return { userId, orgId, categories, lots, restart };
}
