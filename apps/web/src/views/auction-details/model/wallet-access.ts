import { ApiError, type Api } from '@/shared/api';

export function walletAccess(userId: string, orgId: string, lotId: string, storage: () => Storage) {
  const key = `wallet-reload:${JSON.stringify([userId, orgId, lotId])}`;
  let verified = false;
  return {
    async read(api: Api, signal: AbortSignal, deny: (error: ApiError) => void, reload: () => void) {
      try {
        return await api('get', '/wallet', { signal });
      } catch (error) {
        if (!signal.aborted && error instanceof ApiError && error.status === 403) {
          deny(error);
          let retry = false;
          try {
            const tab = storage();
            if (!tab.getItem(key)) {
              tab.setItem(key, '1');
              retry = true;
            }
          } catch {
            // Без устойчивого маркера доступно только ручное обновление.
          }
          if (retry) reload();
        }
        throw error;
      }
    },
    verified() {
      if (verified) return;
      verified = true;
      try {
        storage().removeItem(key);
      } catch {
        // Запрет хранилища не мешает чтению разрешённого снимка.
      }
    },
  };
}
