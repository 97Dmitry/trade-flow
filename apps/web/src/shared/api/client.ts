import "client-only";
import { ApiError, createClient, type Schema } from "@tradeflow/contracts/client";
import type { Api } from "./transport";

const channel = "tradeflow-session";

function announce(event: "login" | "logout") {
  if (typeof BroadcastChannel === "undefined") return;

  const sender = new BroadcastChannel(channel);

  sender.postMessage(event);
  sender.close();
}

export function browserApi(): Api {
  return async (method, path, options) => {
    if (path !== "/auth/login" && path !== "/auth/register")
      throw new TypeError("Нужен контекст сеанса");

    const request = createClient({ baseUrl: location.origin, transport: fetch });
    const result = await request(method, path, options);
    if (path === "/auth/login") announce("login");

    return result;
  };
}

export type SessionChange =
  | "login"
  | "logout"
  | "signed-out"
  | "membership"
  | "role"
  | "checking"
  | "unverified"
  | "restricted";

function expired(error: unknown) {
  return (
    error instanceof ApiError &&
    (error.status === 401 || (error.status === 403 && error.data.code === "CSRF_INVALID"))
  );
}

export function browserSession(
  user: { id: string; csrfToken: string },
  organization: Pick<Schema["Organization"], "id" | "role"> | undefined,
  leave: (reason: SessionChange) => void,
) {
  let lifetime = new AbortController();
  let verification: AbortController | undefined;
  let signingOut = false;

  function stop() {
    lifetime.abort();
    verification?.abort();
    verification = undefined;
  }

  function transport(signal: AbortSignal) {
    return createClient({
      baseUrl: location.origin,
      csrfToken: user.csrfToken,
      organizationId: organization?.id,
      transport(url, init) {
        if (url.origin !== location.origin) throw new TypeError("Недопустимый origin API");

        const headers = new Headers(init.headers);

        headers.set("X-Expected-User-Id", user.id);

        return fetch(url, { ...init, headers, signal });
      },
    });
  }

  async function permission(signal: AbortSignal) {
    // Отдельный транспорт: отказ самой проверки не порождает новую проверку.
    const read = transport(signal);

    if (!organization) {
      await read("get", "/me", {});

      return "restricted";
    }

    const seen = new Set<string>();
    let cursor: string | undefined;

    for (;;) {
      const page = await read("get", "/organizations/mine", { query: { cursor } });

      signal.throwIfAborted();
      const current = page.items.find((item) => item.id === organization.id);

      if (current) {
        if (!current.role) throw new Error("Неизвестная роль");

        return current.role === organization.role ? "restricted" : "role";
      }

      if (page.nextCursor === null) return "membership";
      if (!page.nextCursor || seen.has(page.nextCursor)) throw new Error("Неизвестное членство");
      seen.add(page.nextCursor);
      cursor = page.nextCursor;
    }
  }

  async function verify(denied: boolean) {
    if (denied) {
      stop();
      leave("checking");
    } else if (lifetime.signal.aborted || verification || signingOut) return;

    const controller = new AbortController();

    verification = controller;
    let change: SessionChange;

    try {
      change = await permission(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]));
    } catch (error) {
      change = expired(error) ? "logout" : "unverified";
    } finally {
      if (verification === controller) verification = undefined;
    }

    if (controller.signal.aborted) return;
    // Сбой фонового чтения сам по себе не доказывает отзыв прав.
    if (!denied && (change === "unverified" || change === "restricted")) return;
    stop();
    leave(change);
  }

  const api: Api = async (method, path, options) => {
    lifetime.signal.throwIfAborted();
    if (signingOut) throw new DOMException("Выход из сеанса", "AbortError");

    const logout = path === "/auth/logout";

    if (logout) {
      signingOut = true;
      stop();
      lifetime = new AbortController();
    }

    const signal = options.signal
      ? AbortSignal.any([lifetime.signal, options.signal])
      : lifetime.signal;

    try {
      const result = await transport(signal)(method, path, options);

      signal.throwIfAborted();

      if (logout) {
        stop();
        leave("signed-out");
        announce("logout");
      }

      return result;
    } catch (error) {
      signal.throwIfAborted();

      if (expired(error)) {
        stop();
        leave("logout");
        // Отмена не подтверждает исход ранее отправленной команды.
        signal.throwIfAborted();
      }

      if (
        error instanceof ApiError &&
        ((error.status === 403 && error.data.code !== "OWN_AUCTION") ||
          (error.status === 404 && method === "get" && organization && !path.includes("{")))
      ) {
        await verify(true);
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

    const receiver = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(channel);

    if (receiver) {
      receiver.onmessage = ({ data }) => {
        if (data === "login" || data === "logout") {
          stop();
          leave(data);
        }
      };
    }

    const refresh = () => void verify(false);

    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pagehide", stop);

    return () => {
      receiver?.close();
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }

  return { api, stop, connect, retry: () => verify(true) };
}
