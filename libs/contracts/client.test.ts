import type { AuctionChanged, Schema, SubscriptionAck, WalletChanged } from "@tradeflow/contracts";
import { createClient } from "@tradeflow/contracts/client";
// Проверки компилятора: даже при обнаружении файла тест-раннером запросы не выполняются.
export function checkTypes(changed: AuctionChanged, wallet: WalletChanged, ack: SubscriptionAck) {
  const api = createClient({ baseUrl: "https://example.test", transport: fetch });
  const params = { id: "example" };
  const example: Promise<Schema["Receipt"]> = api("post", "/auctions/{id}/bids", {
    params,
    key: "example",
    body: { amountMinor: "100" },
  });

  void example;
  // @ts-expect-error суммы в JSON передаются строками
  api("post", "/auctions/{id}/bids", { params, key: "example", body: { amountMinor: 100 } });
  // @ts-expect-error для ставки обязателен ключ
  api("post", "/auctions/{id}/bids", { params, body: { amountMinor: "100" } });
  // @ts-expect-error этот метод отсутствует
  api("patch", "/wallet", {});
  // @ts-expect-error в пути нужен id
  api("get", "/auctions/{id}", {});
  // @ts-expect-error недопустимый фильтр
  api("get", "/auctions", { query: { phase: "SOLD" } });
  const edit = "/auctions/{id}";

  api("patch", edit, {
    params,
    body: {
      expectedVersion: 1,
      city: null,
      description: null,
      categoryId: null,
      quantity: null,
      unit: null,
      startMinor: null,
      stepMinor: null,
      durationSeconds: null,
    },
  });
  api("patch", edit, { params, body: { expectedVersion: 1, startsAt: "now" } });
  // @ts-expect-error нельзя очистить название
  api("patch", edit, { params, body: { expectedVersion: 1, title: null } });
  // @ts-expect-error время сбрасывается через now
  api("patch", edit, { params, body: { expectedVersion: 1, startsAt: null } });
  // @ts-expect-error нельзя очистить версию
  api("patch", edit, { params, body: { expectedVersion: null } });
  // @ts-expect-error версия обязательна
  api("patch", edit, { params, body: { city: null } });
  // @ts-expect-error создание не поддерживает очистку
  api("post", "/auctions", { key: "example", body: { title: "Товар", city: null } });
  createClient({
    baseUrl: "https://example.test",
    transport: fetch,
    // @ts-expect-error недопустимый заголовок
    headers: { Authorization: "secret" },
  });
  // @ts-expect-error нет персональных данных
  void changed.userId;
  // @ts-expect-error нет денежных сумм
  void wallet.availableMinor;
  if (!ack.ok) ack.code.toUpperCase();
}
