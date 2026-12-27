import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { ApiError } from "../src/shared/api/index.ts";

// Node Test Runner не разрешает алиасы web из tsconfig.
const hooks = registerHooks({
  resolve(name, context, next) {
    const aliases = {
      "@/shared/api": "../src/shared/api/index.ts",
      "@/shared/lib/command-intent": "../src/shared/lib/command-intent.ts",
    };

    return next(
      Object.hasOwn(aliases, name) ? new URL(aliases[name], import.meta.url).href : name,
      context,
    );
  },
});
const { createAuction } = await import("../src/features/create-auction/api/create-auction.ts");

hooks.deregister();

const input = { title: "  Серверные стойки  ", city: null, startsAt: "now" };
const open = (api) => createAuction(api, "owner", "company");

test("Создание: таймаут, повторная авторизация и ручной повтор исходной команды", async (t) => {
  const deadlines = [];

  t.mock.method(AbortSignal, "timeout", (ms) => {
    assert.equal(ms, 8000);
    const controller = new AbortController();

    deadlines.push(controller);

    return controller.signal;
  });
  const requests = [];

  const api = async (method, path, { body, key, signal }) => {
    requests.push({ method, path, body, key });

    if (requests.length <= 2) {
      return new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }

    if (requests.length === 3) throw new ApiError(401, { message: "Войдите заново" });

    return { id: "created" };
  };

  const scope = new AbortController();
  const first = open(api);
  const sending = first.confirm(input, scope.signal);
  const saved = first.inspect();

  t.after(() => sessionStorage.clear());
  assert.equal(deadlines.length, 1);
  deadlines[0].abort(new DOMException("timeout", "TimeoutError"));
  await assert.rejects(sending, { name: "TimeoutError" });
  assert.deepEqual(first.inspect(), saved);
  assert.throws(() => first.confirm(input, scope.signal), /предыдущей команды/);

  const retry = first.retry(saved.key, scope.signal);

  assert.equal(deadlines.length, 2);
  scope.abort();
  await assert.rejects(retry, { name: "AbortError" });
  const login = new AbortController();

  await assert.rejects(open(api).retry(saved.key, login.signal), { status: 401 });
  const restored = open(api);

  assert.deepEqual(restored.inspect(), saved);
  assert.deepEqual(await restored.retry(saved.key, login.signal), { id: "created" });
  assert.equal(restored.inspect(), null);
  assert.deepEqual(
    requests,
    Array(4).fill({
      method: "post",
      path: "/auctions",
      key: saved.key,
      body: { title: "Серверные стойки", startsAt: "now" },
    }),
  );
});

test("Создание: поздний ответ после ухода с формы не удаляет ключ", async (t) => {
  t.after(() => sessionStorage.clear());
  const scope = new AbortController();
  const response = Promise.withResolvers();
  const create = open(() => response.promise);
  const sending = create.confirm(input, scope.signal);
  const saved = create.inspect();

  scope.abort();
  response.resolve({ id: "late" });
  await assert.rejects(sending, { name: "AbortError" });
  assert.deepEqual(create.inspect(), saved);
});
