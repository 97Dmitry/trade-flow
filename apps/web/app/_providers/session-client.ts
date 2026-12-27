import { QueryCache, QueryClient } from "@tanstack/react-query";

export function createSessionClient(hide: () => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
    queryCache: new QueryCache({
      onError(error, query) {
        if (!(error instanceof Error) || !("status" in error)) return;

        if (error.status === 401) {
          hide();
          client.clear();
        } else if (error.status === 403) {
          client.removeQueries({ queryKey: query.queryKey, exact: true });
        }
      },
    }),
  });

  return client;
}
