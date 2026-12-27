import assert from "node:assert/strict";
import test from "node:test";
import { ApiError, createClient } from "@tradeflow/contracts";
import { createClient as client } from "@tradeflow/contracts/client";

const baseUrl = "https://api.example.test";
const cookie = `__Host-session_id=${"a".repeat(64)}`;

test("SSR: отдельные контексты, одна cookie, без общего кеша и перенаправлений", async () => {
  assert.equal(createClient, client);

  const transport = async (url, init) => {
    assert.equal(url.href, `${baseUrl}/api/v1/wallet`);
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");

    return Response.json(Object.fromEntries(init.headers));
  };

  const read = (organizationId, value) =>
    createClient({ baseUrl, transport, organizationId, headers: { Cookie: value } })(
      "get",
      "/wallet",
      {},
    );
  const demo = `tf_demo_session=${"b".repeat(64)}`;

  assert.deepEqual(await Promise.all([read("one", cookie), read("two", demo)]), [
    { cookie, "x-organization-id": "one" },
    { cookie: demo, "x-organization-id": "two" },
  ]);
});

test("SSR: отказ до отправки чужих заголовков, лишних cookie или мутации", async () => {
  const transport = () => assert.fail("transport called");

  for (const headers of [
    { Authorization: "x" },
    { Host: "x" },
    { "X-Forwarded-Host": "x" },
    { Origin: baseUrl },
    { "X-CSRF-Token": "x" },
    { "X-Organization-Id": "x" },
    { Cookie: `${cookie}; other=x` },
    { Cookie: "other=x" },
    { Cookie: `${cookie}\r\nHost: x` },
    { Cookie: cookie, cookie },
  ]) {
    assert.throws(() => createClient({ baseUrl, transport, headers }), TypeError);
  }

  const api = createClient({ baseUrl, transport, headers: { Cookie: cookie } });

  await assert.rejects(api("get", "/me", { headers: { Authorization: "x" } }), TypeError);
  for (const invalid of ["file:///tmp", "https://user:pass@example.test", `${baseUrl}/api/v1`])
    assert.throws(() => createClient({ baseUrl: invalid, transport }), TypeError);
  await assert.rejects(api("post", "/auth/logout", {}), TypeError);
  await assert.rejects(api("get", "/auctions/{id}", { params: { id: ".." } }), TypeError);
});

test("PATCH: null сохраняется в JSON, пропущенные поля отсутствуют", async () => {
  const signal = new AbortController().signal;
  const api = client({
    baseUrl,
    csrfToken: "csrf",
    transport: async (url, init) => {
      assert.equal(url.href, `${baseUrl}/api/v1/auctions/one%2Ftwo`);
      assert.equal(init.method, "PATCH");
      assert.equal(init.credentials, "same-origin");
      assert.equal(init.mode, "same-origin");
      assert.equal(init.signal, signal);
      assert.deepEqual(Object.fromEntries(init.headers), {
        "content-type": "application/json",
        "x-csrf-token": "csrf",
        "idempotency-key": "edit",
      });
      assert.deepEqual(JSON.parse(init.body), { expectedVersion: 1, city: null });

      return Response.json({ version: 2 });
    },
  });

  assert.deepEqual(
    await api("patch", "/auctions/{id}", {
      params: { id: "one/two" },
      body: { expectedVersion: 1, city: null },
      signal,
      key: "edit",
    }),
    { version: 2 },
  );
});

test("GET: кодирование фильтров, CSV и JSON-ошибка с исходным requestId", async () => {
  const error = { code: "FORBIDDEN", message: "Отказ", requestId: "id" };
  const api = client({
    baseUrl,
    csrfToken: "secret",
    transport: async (url, init) => {
      assert.equal(init.headers.has("X-CSRF-Token"), false);
      if (url.pathname.endsWith(".csv"))
        return new Response("value", { headers: { "content-type": "text/csv; charset=utf-8" } });
      assert.equal(url.search, "?q=a%26b");

      return Response.json(error, { status: 403 });
    },
  });

  assert.equal(await api("get", "/reports/summary.csv", {}), "value");
  await assert.rejects(
    api("get", "/auctions", { query: { q: "a&b", city: undefined } }),
    (e) => e instanceof ApiError && e.status === 403 && e.data.requestId === "id",
  );
});
