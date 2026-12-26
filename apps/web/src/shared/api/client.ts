import 'client-only';
import { ApiError, createClient, type Schema } from '@tradeflow/contracts/client';
import type { Api } from './transport';

const channel = 'tradeflow-session';

function announce(event: 'login' | 'logout') {
  if (typeof BroadcastChannel === 'undefined') return;
  const sender = new BroadcastChannel(channel);
  sender.postMessage(event);
  sender.close();
}

export function browserApi(): Api {
  return async (method, path, options) => {
    if (path !== '/auth/login' && path !== '/auth/register')
      throw new TypeError('Нужен контекст сеанса');
    const request = createClient({ baseUrl: location.origin, transport: fetch });
    const result = await request(method, path, options);
    if (path === '/auth/login') announce('login');
    return result;
  };
}

export function browserSession(
  user: { id: string; csrfToken: string },
  organization: Pick<Schema['Organization'], 'id' | 'role'> | undefined,
  leave: (reason: 'login' | 'logout' | 'signed-out' | 'membership') => void,
) {
  let lifetime = new AbortController();
  let signingOut = false;
  const stop = () => lifetime.abort();
  const api: Api = async (method, path, options) => {
    lifetime.signal.throwIfAborted();
    if (signingOut) throw new DOMException('Выход из сеанса', 'AbortError');
    const logout = path === '/auth/logout';
    if (logout) {
      signingOut = true;
      stop();
      lifetime = new AbortController();
    }
    const signal = options.signal
      ? AbortSignal.any([lifetime.signal, options.signal])
      : lifetime.signal;
    try {
      const result = await createClient({
        baseUrl: location.origin,
        csrfToken: user.csrfToken,
        organizationId: organization?.id,
        transport(url, init) {
          if (url.origin !== location.origin) throw new TypeError('Недопустимый origin API');
          const headers = new Headers(init.headers);
          headers.set('X-Expected-User-Id', user.id);
          return fetch(url, { ...init, headers, signal });
        },
      })(method, path, options);
      signal.throwIfAborted();
      if (logout) {
        stop();
        leave('signed-out');
        announce('logout');
      }
      return result;
    } catch (error) {
      signal.throwIfAborted();
      if (
        error instanceof ApiError &&
        (error.status === 401 || (error.status === 403 && error.data.code === 'CSRF_INVALID'))
      ) {
        stop();
        leave('logout');
        // Отмена не подтверждает исход ранее отправленной команды.
        signal.throwIfAborted();
      }
      throw error;
    } finally {
      if (logout) signingOut = false;
    }
  };

  function connect() {
    // Повторное подключение эффектов в Strict Mode.
    if (lifetime.signal.aborted) lifetime = new AbortController();
    const receiver = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(channel);
    if (receiver) {
      receiver.onmessage = ({ data }) => {
        if (!lifetime.signal.aborted && (data === 'login' || data === 'logout')) {
          stop();
          leave(data);
        }
      };
    }
    async function verify() {
      const { signal } = lifetime;
      if (signal.aborted || signingOut) return;
      try {
        if (!organization) {
          await api('get', '/me', {});
          return;
        }
        // Список активных членств также проверяет X-Expected-User-Id.
        let cursor: string | undefined;
        for (;;) {
          const page = await api('get', '/organizations/mine', { query: { cursor } });
          if (signal.aborted) return;
          const current = page.items.find((item) => item.id === organization.id);
          if (current) {
            if (!current.role || current.role === organization.role) return;
            break;
          }
          if (page.nextCursor === null) break;
          if (!page.nextCursor || page.nextCursor === cursor) return;
          cursor = page.nextCursor;
        }
      } catch {
        // 401 уже обработан в api. Сбой чтения не доказывает отзыв членства.
        return;
      }
      stop();
      leave('membership');
    }
    window.addEventListener('online', verify);
    window.addEventListener('focus', verify);
    window.addEventListener('pagehide', stop);
    return () => {
      receiver?.close();
      window.removeEventListener('online', verify);
      window.removeEventListener('focus', verify);
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }
  return { api, stop, connect };
}
