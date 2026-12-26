import { QueryCache, QueryClient, type QueryKey } from '@tanstack/react-query';

// Все приватные ключи начинаются с [ресурс, пользователь, компания].
function marker([resource, user, org]: QueryKey) {
  return `query-reload:${JSON.stringify([user, org, resource])}`;
}

export function createSessionClient(hide: () => void, storage: () => Storage, reload: () => void) {
  let blocked = false;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
    queryCache: new QueryCache({
      onError(error, query) {
        if (blocked || !(error instanceof Error) || !('status' in error)) return;
        if (error.status !== 401 && error.status !== 403) return;
        blocked = true;
        hide();
        client.clear();
        try {
          const tab = storage();
          const key = marker(query.queryKey);
          if (tab.getItem(key)) return;
          tab.setItem(key, '1');
        } catch {
          // Без маркера между загрузками безопасен только ручной повтор.
          return;
        }
        reload();
      },
      onSuccess(_, query) {
        if (blocked) return;
        try {
          storage().removeItem(marker(query.queryKey));
        } catch {
          // Разрешённый ответ не зависит от доступности хранилища.
        }
      },
    }),
  });
  return client;
}
