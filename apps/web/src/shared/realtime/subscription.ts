import { io } from "socket.io-client";
import type { AuctionChanged, WalletChanged, SubscriptionAck } from "@tradeflow/contracts";

export type Connection = "live" | "polling" | "offline";

export function subscribe(
  auctionId: string,
  organizationId: string,
  callbacks: {
    connection: (mode: Connection) => void;
    auction: (version: number) => void;
    wallet: (version: string) => void;
    notifications: () => void;
    focus: () => void;
  },
) {
  const socket = io({
    transports: ["websocket"],
    autoConnect: false,
    reconnectionDelayMax: 2000,
  });
  let stopped = false,
    generation = 0;
  let subscribing = false;
  let mode: Connection | undefined;
  let reconnect: number | undefined;

  function report(next: Connection) {
    if (stopped || mode === next) return;
    mode = next;
    callbacks.connection(next);
  }

  const fallback = () => {
    report(navigator.onLine ? "polling" : "offline");
  };

  const ack = window.setTimeout(fallback, 2000);

  socket.on("auction.changed", (event: AuctionChanged) => {
    if (!stopped && event.auctionId === auctionId) callbacks.auction(event.version);
  });
  socket.on("wallet.changed", (event: WalletChanged) => {
    if (!stopped) callbacks.wallet(event.version);
  });
  socket.on("notifications.changed", () => {
    if (!stopped) callbacks.notifications();
  });

  function join() {
    if (stopped || subscribing || !socket.connected || mode === "live") return;
    subscribing = true;
    window.clearTimeout(ack);
    const current = ++generation;

    socket
      .timeout(1800)
      .emit(
        "auction.subscribe",
        { auctionId, organizationId },
        (error: Error | null, result?: SubscriptionAck) => {
          if (stopped || current !== generation) return;
          subscribing = false;
          if (!socket.connected) return;
          if (error || !result?.ok) return fallback();
          report("live");
        },
      );
  }

  socket.on("connect", join);
  socket
    .on("disconnect", () => {
      generation++;
      subscribing = false;
      fallback();
    })
    .on("connect_error", fallback);

  function offline() {
    socket.disconnect();
    fallback();
  }

  function online() {
    fallback();
    socket.connect();
  }

  window.addEventListener("focus", callbacks.focus);
  window.addEventListener("offline", offline);
  window.addEventListener("online", online);
  if (navigator.onLine) socket.connect();
  else offline();

  return {
    // После принудительного отключения возобновляем связь только после проверки прав REST.
    verified(published: boolean) {
      if (stopped) return;

      // Подписка на черновик отклоняется. После публикации транспорт уже подключён.
      if (socket.connected) {
        if (published) join();

        return;
      }

      if (socket.active || reconnect !== undefined) return;
      reconnect = window.setTimeout(() => {
        reconnect = undefined;
        if (!stopped && navigator.onLine && !socket.active) socket.connect();
      }, 1000);
    },
    stop() {
      stopped = true;
      socket.disconnect();
      window.clearTimeout(ack);
      window.clearTimeout(reconnect);
      window.removeEventListener("focus", callbacks.focus);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    },
  };
}
