import { io } from "socket.io-client";

type Auth = { userId: string; orgId: string; csrfToken: string };
type Command =
  | { type: "status" | "stop" }
  | { type: "start"; settings: Record<string, string | number | boolean> }
  | { type: "credit"; key: string };

export function openDevTools(auth: Auth, changed: (connected: boolean) => void) {
  const socket = io({
    path: "/socket.io/devtools",
    transports: ["websocket"],
    forceNew: true,
    auth,
    autoConnect: false,
  });

  socket.on("connect", () => changed(true));
  socket.on("disconnect", () => changed(false));
  socket.on("connect_error", () => changed(false));
  socket.connect();

  return {
    async send(command: Command): Promise<unknown> {
      // Нельзя ставить старт или выдачу в очередь до следующего соединения.
      if (!socket.connected) throw new Error("Нет связи с DevTools");

      return socket.timeout(8000).emitWithAck("command", command);
    },
    close() {
      socket.removeAllListeners();
      socket.close();
    },
  };
}
