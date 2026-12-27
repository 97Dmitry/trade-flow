type Clock = {
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(timer: number): void;
};

// Версии уже применённого снимка. nextMs задаёт ближайшую проверку фазы.
type Versions = { auction: number; wallet?: string; nextMs?: number };
type Mode = "live" | "polling" | "offline";

export function createRefreshScheduler(
  clock: Clock,
  read: (signal: AbortSignal) => Promise<Versions>,
  onError: (error: unknown) => void,
) {
  let active: AbortController | undefined;
  let mode: Mode = "offline";
  let periodic: number | undefined, batch: number | undefined, phase: number | undefined;
  let auction = 0,
    target = 0,
    wallet = 0n,
    balance = 0n;
  let stopped = false,
    requested = false,
    failed = false;

  function enabled() {
    return mode !== "offline" && !stopped;
  }

  function interval() {
    return mode === "live" ? 15000 : 3000;
  }

  function reconcile() {
    if (!enabled()) return;
    periodic = clock.setTimeout(reconcile, interval());
    void refresh();
  }

  // Отсчёт от первого сигнала: следующий сигнал может поднять цель, но не сдвинуть таймер.
  function schedule() {
    if (
      enabled() &&
      !active &&
      !failed &&
      batch === undefined &&
      (auction < target || wallet < balance)
    ) {
      batch = clock.setTimeout(refresh, 150);
    }
  }

  function checkLater(ms: number) {
    if (phase !== undefined) clock.clearTimeout(phase);
    // Более дальний дедлайн пересчитаем на очередной сверке. 30 суток
    // не помещаются в знаковый 32-битный таймер браузера.
    if (enabled() && ms < interval()) phase = clock.setTimeout(refresh, ms);
  }

  async function refresh() {
    if (!enabled()) return;

    if (active) {
      requested = true;

      return;
    }

    if (batch !== undefined) clock.clearTimeout(batch);
    if (phase !== undefined) clock.clearTimeout(phase);
    batch = phase = undefined;
    const controller = new AbortController();

    active = controller;

    try {
      const current = await read(controller.signal);
      if (active !== controller) return;
      failed = false;
      auction = current.auction;
      wallet = BigInt(current.wallet ?? 0);
      if (current.nextMs !== undefined) checkLater(current.nextMs);
    } catch (error) {
      if (active !== controller) return;
      failed = true;
      onError(error);
      checkLater(3000);
    } finally {
      // После reconnect слот уже может принадлежать следующему чтению.
      if (active === controller) {
        active = undefined;

        if (requested) {
          requested = false;
          void refresh();
        } else {
          schedule();
        }
      }
    }
  }

  function connect(next: Mode) {
    if (mode === next && next === "polling") return;
    if (periodic !== undefined) clock.clearTimeout(periodic);
    if (phase !== undefined) clock.clearTimeout(phase);
    if (batch !== undefined) clock.clearTimeout(batch);
    periodic = phase = batch = undefined;
    mode = next;

    if (next === "offline") {
      requested = false;
      const previous = active;

      active = undefined;
      previous?.abort();

      return;
    }

    reconcile();
  }

  return {
    connect,
    refresh,
    auctionChanged(version: number) {
      if (!Number.isSafeInteger(version) || version <= target) return;
      target = version;
      schedule();
    },
    walletChanged(version: string) {
      if (!/^\d+$/.test(version) || BigInt(version) <= balance) return;
      balance = BigInt(version);
      schedule();
    },
    stop() {
      stopped = true;
      connect("offline");
    },
  };
}
