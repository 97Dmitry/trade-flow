import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { commandIntent } from "./command-intent";
import { ApiError } from "../api";
import { message } from "../ui";

type Action<T extends object> = () => {
  store: ReturnType<typeof commandIntent<T>>;
  submit: (key: string, body: T, signal: AbortSignal) => Promise<{ version: number }>;
};

export type CommandSnapshot = {
  version: number;
  disabled: boolean;
  refresh: () => void;
  readStarted: number;
};

export function useCommandResponse<T extends object>(
  open: Action<T>,
  { version, disabled, refresh, readStarted }: CommandSnapshot,
  uncertain: (status: number, replay: boolean) => boolean,
) {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ key: string; body: T }>();
  const [expired, setExpired] = useState<{ key: string; after: number }>();
  const [error, fail] = useState("");
  const [accepted, setAccepted] = useState<number>();
  const request = useRef<AbortController | null>(null);
  const reread = useEffectEvent(refresh);

  useEffect(() => {
    try {
      const saved = open().store.inspect(Date.now());
      if (saved?.status === "pending") setPending(saved);

      if (saved?.status === "expired") {
        setExpired({ key: saved.key, after: performance.now() });
        reread();
      }

      setReady(true);
    } catch {
      fail("Не удалось прочитать сохранённый запрос. Проверьте хранилище вкладки.");
    }

    return () => request.current?.abort();
  }, [open]);

  useEffect(() => {
    if (!expired || readStarted <= expired.after) return;

    try {
      open().store.finish(expired.key);
      setExpired(undefined);
      fail(
        "Срок защиты запроса истёк. Состояние обновлено. Проверьте данные перед новым действием.",
      );
    } catch {
      fail("Не удалось очистить запрос. Проверьте хранилище вкладки.");
    }
  }, [expired, readStarted, open]);

  async function send(body?: T) {
    if (!ready || disabled || request.current || expired || !navigator.onLine) return;

    const controller = new AbortController();

    request.current = controller;
    setBusy(true);
    fail("");

    try {
      const { store, submit } = open();
      const intent = pending
        ? store.retry(pending.key, Date.now())
        : body && store.confirm(body, Date.now(), () => crypto.randomUUID());

      if (!intent) {
        if (pending) setExpired({ key: pending.key, after: performance.now() });
        setPending(undefined);

        return;
      }

      setPending(intent);

      try {
        const receipt = await submit(
          intent.key,
          intent.body,
          AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        );

        // Квитанция подтверждает результат команды. Состояние экрана меняет только GET.
        setAccepted(receipt.version);
      } catch (e) {
        if (!(e instanceof ApiError) || uncertain(e.status, !!pending)) {
          fail("Ответ не получен. Проверьте результат исходного запроса.");

          return;
        }

        fail(message(e));
      }

      store.finish(intent.key);
      setPending(undefined);
    } catch (e) {
      fail(
        e instanceof SyntaxError || e instanceof DOMException
          ? "Не удалось сохранить запрос. Проверьте хранилище вкладки."
          : message(e),
      );
    } finally {
      request.current = null;
      setBusy(false);
      if (!controller.signal.aborted) refresh();
    }
  }

  return {
    pending: pending?.body,
    busy,
    expired: !!expired,
    error,
    accepted,
    blocked:
      !ready || busy || !!pending || !!expired || (accepted !== undefined && version < accepted),
    confirm: (body: T) => void send(body),
    retry: () => void send(),
  };
}
