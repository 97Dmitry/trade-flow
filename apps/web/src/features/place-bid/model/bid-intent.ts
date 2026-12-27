import { commandIntent } from "@/shared/lib/command-intent";

function bidBody(input: unknown) {
  if (
    !input ||
    typeof input !== "object" ||
    !("amountMinor" in input) ||
    typeof input.amountMinor !== "string" ||
    !/^[1-9]\d{0,14}$/.test(input.amountMinor)
  ) {
    throw new Error("Проверьте сумму ставки");
  }

  return { amountMinor: input.amountMinor };
}

export function bidIntent(userId: string, organizationId: string, resourceId: string) {
  const store = commandIntent(
    sessionStorage,
    {
      userId,
      organizationId,
      resourceId,
      operation: "bid",
    },
    bidBody,
    null,
  );
  // Вкладка могла перезагрузиться с неподтверждённой ставкой прежней версии клиента.
  const legacy = `bid:${userId}:${organizationId}:${resourceId}`;
  const raw = sessionStorage.getItem(legacy);

  if (raw !== null && !store.inspect(Date.now())) {
    const data = JSON.parse(raw);

    store.confirm(bidBody(data), Date.now(), () => data.key);
    sessionStorage.removeItem(legacy);
  }

  return store;
}
