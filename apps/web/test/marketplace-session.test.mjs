import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { webImports } from "./web-imports.mjs";

test("F6: SSR и клиент используют одинаковые ключи каталога с реальным пользователем и компанией", async (t) => {
  // Вне Next разрешаем только зависимости серверной загрузки каталога.
  const hooks = webImports({
    "server-only": "data:text/javascript,export{}",
    "./model/catalog-queries": "../src/views/marketplace/model/catalog-queries.ts",
    "./catalog-params": "../src/views/marketplace/model/catalog-params.ts",
  });

  t.after(() => hooks.deregister());
  const { loadMarketplace } = await import("../src/views/marketplace/server.ts");
  const { catalogQueries } = await import("../src/views/marketplace/model/catalog-queries.ts");
  const fetch = t.mock.method(QueryClient.prototype, "fetchQuery");
  const api = async () => ({ items: [] });

  for (const [user, org] of [
    ["u", "a"],
    ["v", "a"],
    ["u", "b"],
  ]) {
    const query = `org=${org}&min=10`;
    const snapshot = await loadMarketplace(api, query, user);

    assert.equal(snapshot.userId, user);
    assert.equal(snapshot.orgId, org);
    const client = catalogQueries(api, query, user, org);
    const keys = fetch.mock.calls.slice(-2).map(({ arguments: [request] }) => request.queryKey);

    assert.deepEqual(keys, [client.categories.queryKey, client.lots.queryKey]);
    for (const key of keys) assert.deepEqual(key.slice(1, 3), [user, org]);
  }
});
