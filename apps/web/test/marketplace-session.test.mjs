import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryObserver, focusManager, onlineManager } from "@tanstack/react-query";
import { createSessionClient } from "../app/_providers/session-client.ts";
import { webImports } from "./web-imports.mjs";

test("F6: SSR и клиент используют одинаковые ключи каталога с реальным пользователем и компанией", async (t) => {
  // Вне Next разрешаем только зависимости серверной загрузки каталога.
  const hooks = webImports({
    "server-only": "data:text/javascript,export{}",
    "./model/catalog-queries": "../src/views/marketplace/model/catalog-queries.ts",
    "./model/catalog-params": "../src/views/marketplace/model/catalog-params.ts",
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

test("SE-06: фокус и восстановление сети обновляют одну страницу без нового PIT", async (t) => {
  const hooks = webImports({
    "./catalog-params": "../src/views/marketplace/model/catalog-params.ts",
  });

  t.after(() => hooks.deregister());
  const { catalogQueries } = await import("../src/views/marketplace/model/catalog-queries.ts");
  const client = createSessionClient(() => {});
  const batches = [];
  const pending = Promise.withResolvers();

  const api = async (_method, path, { query }) => {
    assert.equal(path, "/auctions");
    assert.equal(query.cursor, undefined);
    batches.push(query.visibleIds);
    if (batches.length === 1) await pending.promise;

    return { items: [{ id: "b", version: batches.length }], source: "postgres", nextCursor: null };
  };

  const request = catalogQueries(api, "cursor=previous", "user", "org").lots;
  const initialData = {
    items: [{ id: "a" }, { id: "b" }],
    nextCursor: "keep",
    source: "opensearch",
  };
  const observer = new QueryObserver(client, { ...request, staleTime: 15_000, initialData });

  client.mount();
  const unsubscribe = observer.subscribe(() => {});

  t.after(() => {
    pending.resolve();
    unsubscribe();
    client.unmount();
    client.clear();
    onlineManager.setOnline(true);
    focusManager.setFocused(undefined);
  });
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  const reconnect = () => {
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
  };

  assert.deepEqual(batches, []);
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await flush();
  assert.deepEqual(batches, ["a,b"]);
  reconnect();
  await flush();
  assert.deepEqual(batches, ["a,b"]);
  pending.resolve();
  await flush();
  assert.deepEqual(observer.getCurrentResult().data, {
    ...initialData,
    items: [{ id: "b", version: 1 }],
  });
  reconnect();
  await flush();
  assert.deepEqual(batches, ["a,b", "b"]);
  assert.deepEqual(observer.getCurrentResult().data, {
    ...initialData,
    items: [{ id: "b", version: 2 }],
  });
});

test("SE-06: 32 каталога обновляют видимые карточки без новых PIT и смены курсора", async (t) => {
  const hooks = webImports({
    "./catalog-params": "../src/views/marketplace/model/catalog-params.ts",
  });

  t.after(() => hooks.deregister());
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const { catalogQueries } = await import("../src/views/marketplace/model/catalog-queries.ts");
  let opened = 0;
  const batches = [];

  const api = async (_method, path, { query }) => {
    assert.equal(path, "/auctions");

    if (!query.visibleIds) {
      opened++;

      return {
        items: [{ id: "a" }, { id: "b" }, { id: "c" }],
        source: "opensearch",
        nextCursor: `cut-${Date.now()}`,
      };
    }

    assert.equal(query.cursor, undefined);
    batches.push(query.visibleIds);

    return {
      items: [{ id: "c" }, { id: "d" }, { id: "a", updated: Date.now() }],
      source: "postgres",
      nextCursor: null,
    };
  };

  const tabs = Array.from({ length: 32 }, (_, i) => ({
    client: new QueryClient(),
    request: catalogQueries(api, "cursor=next", `u${i}`, "company").lots,
  }));
  const wave = () =>
    Promise.all(
      tabs.map(({ client, request }) =>
        Promise.all([client.fetchQuery(request), client.fetchQuery(request)]),
      ),
    );

  await wave();
  const attempts = [opened];

  for (let i = 1; i <= 3; i++) {
    t.mock.timers.tick(15000);
    await wave();
    attempts.push(opened);
  }

  assert.deepEqual(attempts, [32, 32, 32, 32]);
  assert.equal(batches.length, 96);
  assert.ok(batches.slice(0, 32).every((ids) => ids === "a,b,c"));
  assert.ok(batches.slice(32).every((ids) => ids === "a,c"));

  for (const { client, request } of tabs) {
    assert.deepEqual(client.getQueryData(request.queryKey), {
      items: [{ id: "a", updated: 46000 }, { id: "c" }],
      source: "opensearch",
      nextCursor: "cut-1000",
    });
    client.clear();
  }
});
