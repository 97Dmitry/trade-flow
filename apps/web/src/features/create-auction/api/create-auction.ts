import { z } from "zod";
import { ApiError, type Api } from "@/shared/api";
import { commandIntent } from "@/shared/lib/command-intent";

const amount = z.string().regex(/^(?:[1-9]\d{0,13}|100000000000000)$/);
const draft = z.strictObject({
  title: z.string().trim().min(5).max(140),
  description: z.string().trim().min(20).max(5000).optional(),
  city: z.string().trim().min(2).max(80).optional(),
  categoryId: z.string().min(1).optional(),
  quantity: z.int().min(1).max(1000000).optional(),
  unit: z.string().trim().min(1).max(20).optional(),
  startMinor: amount.optional(),
  stepMinor: amount.optional(),
  durationSeconds: z.int().min(120).max(604800).optional(),
  startsAt: z.union([z.literal("now"), z.iso.datetime()]),
});

function normalize(value: unknown) {
  const result = draft.safeParse(value);
  if (!result.success) throw Error("Проверьте название, параметры партии и условия торгов");

  return result.data;
}

export function createAuction(api: Api, userId: string, organizationId: string) {
  function intent() {
    return commandIntent(
      sessionStorage,
      { userId, organizationId, operation: "CREATE_AUCTION", resourceId: "new" },
      normalize,
      24 * 60 * 60 * 1000,
    );
  }

  async function send(
    { body, key }: { body: z.infer<typeof draft>; key: string },
    retry: boolean,
    lifetime: AbortSignal,
  ) {
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(8000)]);

    try {
      const saved = await api("post", "/auctions", { body, key, signal });

      signal.throwIfAborted();
      intent().finish(key);

      return saved;
    } catch (error) {
      signal.throwIfAborted();
      // Отказ в доступе при повторе ничего не говорит о результате первого запроса.
      if (
        error instanceof ApiError &&
        ([400, 409, 422].includes(error.status) ||
          (!retry && [401, 403, 404].includes(error.status)))
      )
        intent().finish(key);
      throw error;
    }
  }

  return {
    inspect: () => intent().inspect(Date.now()),
    confirm(
      input: { [K in keyof z.infer<typeof draft>]: z.infer<typeof draft>[K] | null },
      lifetime: AbortSignal,
    ) {
      lifetime.throwIfAborted();
      const body = normalize(
        Object.fromEntries(Object.entries(input).filter(([, v]) => v !== null)),
      );
      const store = intent();
      const now = Date.now();
      if (store.inspect(now)) throw Error("Сначала проверьте результат предыдущей команды");

      return send(
        store.confirm(body, now, () => crypto.randomUUID()),
        false,
        lifetime,
      );
    },
    retry(key: string, lifetime: AbortSignal) {
      lifetime.throwIfAborted();
      const saved = intent().retry(key, Date.now());
      if (!saved) throw Error("Сначала проверьте список лотов");

      return send(saved, true, lifetime);
    },
    async checkExpired(key: string, lifetime: AbortSignal) {
      const saved = intent().inspect(Date.now());
      if (saved?.status !== "expired" || saved.key !== key)
        throw Error("Состояние команды изменилось. Обновите страницу");

      const signal = AbortSignal.any([lifetime, AbortSignal.timeout(8000)]);
      const page = await api("get", "/me/auctions", { signal });

      signal.throwIfAborted();

      return { items: page.items, acknowledge: () => intent().finish(key) };
    },
  };
}
