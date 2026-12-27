import { ApiError, type Api } from '@/shared/api';

export async function readWallet(api: Api, signal: AbortSignal, deny: (error: ApiError) => void) {
  try {
    return await api('get', '/wallet', { signal });
  } catch (error) {
    if (!signal.aborted && error instanceof ApiError && [401, 403, 404].includes(error.status))
      deny(error);
    throw error;
  }
}
