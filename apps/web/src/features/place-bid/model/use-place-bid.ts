import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useSession } from "@/entities/session";
import { message } from "@/shared/ui";
import { money } from "@/shared/lib/money";
import { bidIntent } from "./bid-intent";
import { bidAttempt } from "./bid-attempt";
import { placeBid } from "../api/place-bid";

type Intent = { amountMinor: string; key: string };
type Outcome = { ok: boolean; message: string };

export function usePlaceBid(id: string, refresh: () => void) {
  const { api, org, user } = useSession();
  const [intent, setIntent] = useState<Intent | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false),
    [outcome, result] = useState<Outcome>();
  const attempts = useRef(0),
    inFlight = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      const saved = bidIntent(user.id, org.id, id).inspect(Date.now());

      setIntent(saved?.status === "pending" ? { key: saved.key, ...saved.body } : null);
      setReady(true);
    } catch {
      result({
        ok: false,
        message: "Не удалось прочитать сохранённую ставку. Проверьте хранилище вкладки.",
      });
    }

    return () => inFlight.current?.abort();
  }, [user.id, org.id, id]);

  async function send(command: Intent, replay = true) {
    if (inFlight.current || !navigator.onLine) return;

    const controller = new AbortController();

    inFlight.current = controller;
    setBusy(true);
    result(undefined);

    try {
      const store = bidIntent(user.id, org.id, id);
      const saved = store.retry(command.key, Date.now());

      if (!saved) {
        setIntent(null);

        return;
      }

      const attempt = await bidAttempt(
        () =>
          placeBid(
            api,
            id,
            saved.key,
            saved.body.amountMinor,
            AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
          ),
        replay,
        () => store.finish(saved.key),
      );

      if (attempt.status === "verify-access") {
        attempts.current = 3;
        result({
          ok: false,
          message: `${message(attempt.error)}. После восстановления доступа проверьте ставку.`,
        });

        return;
      }

      if (attempt.status === "retry") {
        attempts.current++;

        return;
      }

      setIntent(null);

      if (attempt.status === "rejected") {
        result({ ok: false, message: message(attempt.error) });
      } else {
        const { receipt } = attempt;

        result({
          ok: true,
          message: `Ставка №${receipt.ordinal} принята: ${money(receipt.amountMinor)}`,
        });
      }
    } catch {
      attempts.current = 3;
      result({ ok: false, message: "Проверьте хранилище вкладки и повторите проверку ставки." });
    } finally {
      inFlight.current = null;
      setBusy(false);
      refresh();
    }
  }

  const retry = useEffectEvent(() => {
    if (intent && attempts.current < 3) void send(intent);
  });

  useEffect(() => {
    if (!intent || busy || attempts.current >= 3) return;

    const timer = window.setTimeout(() => retry(), attempts.current * 1500);
    const online = () => retry();

    window.addEventListener("online", online);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", online);
    };
  }, [intent, busy]);

  function confirm(amountMinor: string) {
    if (!ready || intent || inFlight.current || !navigator.onLine) return;

    let command: Intent;

    try {
      const saved = bidIntent(user.id, org.id, id).confirm({ amountMinor }, Date.now(), () =>
        crypto.randomUUID(),
      );

      command = { key: saved.key, ...saved.body };
    } catch {
      result({
        ok: false,
        message: "Не удалось сохранить ключ для повтора. Разрешите хранилище вкладки.",
      });

      return;
    }

    attempts.current = 0;
    setIntent(command);
    void send(command, false);
  }

  return { ready, intent, busy, outcome, confirm, retry: () => intent && void send(intent) };
}
