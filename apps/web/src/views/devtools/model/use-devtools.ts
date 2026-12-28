import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useSession } from "@/entities/session";
import { openDevTools } from "@/shared/realtime";
import { status, type Settings } from "./simulation";

const receipt = z.object({
  ok: z.literal(true),
  transactionId: z.string().uuid(),
  amountMinor: z.literal("15000000"),
  replayed: z.boolean(),
});
type Status = z.infer<typeof status>;

export function useDevTools() {
  const { user, org } = useSession();
  const connection = useRef<ReturnType<typeof openDevTools> | null>(null);
  const [state, setState] = useState<Status | "offline">();
  const revision = useRef(0);

  useEffect(() => {
    const socket = openDevTools(
      { userId: user.id, orgId: org.id, csrfToken: user.csrfToken },
      (connected) => {
        if (connected) void sync();
        else setState("offline");
      },
    );

    connection.current = socket;
    let reading = false;

    async function sync() {
      if (reading) return;
      reading = true;
      const current = revision.current;
      const next = await socket
        .send({ type: "status" })
        .then((v) => status.parse(v))
        .catch(() => "offline" as const);

      reading = false;
      if (socket === connection.current && current === revision.current) setState(next);
    }

    const timer = window.setInterval(sync, 3000);

    return () => {
      window.clearInterval(timer);
      connection.current = null;
      socket.close();
    };
  }, [org.id, user.id, user.csrfToken]);

  async function toggle(settings?: Settings) {
    const socket = connection.current;
    const result = await socket
      ?.send(settings ? { type: "start", settings } : { type: "stop" })
      .catch(() => null);
    if (connection.current !== socket) return;
    revision.current++;
    const next = status.safeParse(result);
    if (!next.success) throw new Error("Команда не подтверждена. Проверьте состояние ботов.");
    setState(next.data);
  }

  async function credit(key: string) {
    const response = await connection.current?.send({ type: "credit", key }).catch(() => null);
    const result = receipt.safeParse(response);
    if (!result.success) throw new Error("Нет квитанции. Повторите то же пополнение.");

    return result.data;
  }

  return { state, toggle, credit };
}
