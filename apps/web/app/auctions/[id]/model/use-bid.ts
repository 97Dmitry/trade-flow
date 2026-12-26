import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { ApiError } from '@/shared/api';
import { useSession } from '@/shared/auth';
import { message } from '@/shared/ui';
import { money } from '@/shared/lib/format';

type Intent = { amountMinor: string; key: string };
type Outcome = { ok: boolean; message: string };

function restore(name: string): Intent | null {
  const raw = sessionStorage.getItem(name);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (
      typeof data.key === 'string' &&
      typeof data.amountMinor === 'string' &&
      /^[1-9]\d{0,14}$/.test(data.amountMinor)
    )
      return { key: data.key, amountMinor: data.amountMinor };
  } catch {
    /* Повреждённую запись никогда не отправляем. */
  }
  return null;
}

export function useBid(id: string, refresh: () => void) {
  const { api, org, user } = useSession();
  const name = `bid:${user.id}:${org.id}:${id}`;
  const [intent, setIntent] = useState<Intent | null>(() => restore(name));
  const [busy, setBusy] = useState(false),
    [outcome, result] = useState<Outcome>();
  const attempts = useRef(0),
    inFlight = useRef(false);
  async function send(command: Intent) {
    if (inFlight.current || !navigator.onLine) return;
    inFlight.current = true;
    setBusy(true);
    result(undefined);
    try {
      const receipt = await api('post', '/auctions/{id}/bids', {
        params: { id },
        body: { amountMinor: command.amountMinor },
        key: command.key,
        signal: AbortSignal.timeout(8000),
      });
      result({
        ok: true,
        message: `Ставка №${receipt.ordinal} принята: ${money(receipt.amountMinor)}`,
      });
    } catch (e) {
      // Только окончательный HTTP-ответ разрешает начать новую команду.
      if (!(e instanceof ApiError) || e.status >= 500 || [408, 429].includes(e.status)) {
        attempts.current++;
        return;
      }
      result({ ok: false, message: message(e) });
    } finally {
      inFlight.current = false;
      setBusy(false);
      refresh();
    }
    sessionStorage.removeItem(name);
    setIntent(null);
  }
  const retry = useEffectEvent(() => {
    if (intent && attempts.current < 3) void send(intent);
  });
  useEffect(() => {
    if (!intent || busy || attempts.current >= 3) return;
    const timer = window.setTimeout(() => retry(), attempts.current * 1500);
    const online = () => retry();
    window.addEventListener('online', online);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', online);
    };
  }, [intent, busy]);
  function confirm(amountMinor: string) {
    if (intent || inFlight.current || !navigator.onLine) return;
    const command = { key: crypto.randomUUID(), amountMinor };
    try {
      sessionStorage.setItem(name, JSON.stringify(command));
    } catch {
      result({
        ok: false,
        message: 'Не удалось сохранить ключ для повтора. Разрешите хранилище вкладки.',
      });
      return;
    }
    attempts.current = 0;
    setIntent(command);
    void send(command);
  }
  return { intent, busy, outcome, confirm, retry: () => intent && void send(intent) };
}
