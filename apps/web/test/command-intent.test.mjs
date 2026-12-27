import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { commandIntent } from "../src/shared/lib/command-intent.ts";
import { publishBody } from "../src/features/publish-auction/model/publish-intent.ts";
import { cancelBody } from "../src/features/cancel-auction/model/cancel-intent.ts";

const day = 86_400_000;
const uuid = () => crypto.randomUUID();
const scope = { userId: "seller", organizationId: "company", resourceId: "lot" };
const cancellation = { expectedVersion: 4, reason: "Ошибка в описании" };

test("F3: действия продавца восстанавливают исходный HTTP-запрос независимо друг от друга", async (t) => {
  const aliases = new Map([
    ["@/shared/lib/command-intent", "../src/shared/lib/command-intent.ts"],
    ["../model/cancel-intent", "../src/features/cancel-auction/model/cancel-intent.ts"],
    ["../model/publish-intent", "../src/features/publish-auction/model/publish-intent.ts"],
  ]);
  const hooks = registerHooks({
    resolve(name, context, next) {
      return next(
        aliases.has(name) ? new URL(aliases.get(name), import.meta.url).href : name,
        context,
      );
    },
  });

  t.after(() => hooks.deregister());
  const { publishAuction } = await import("../src/features/publish-auction/api/publish-auction.ts");
  const { cancelAuction } = await import("../src/features/cancel-auction/api/cancel-auction.ts");
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");

  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: tab() });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else delete globalThis.sessionStorage;
  });
  const requests = [];

  const api = async (method, path, { key, body, params }) => {
    requests.push({ method, path, key, body, params });
    if (requests.length % 2) throw Error("timeout");

    return { version: body.expectedVersion + 1 };
  };

  for (const [action, operation, input] of [
    [publishAuction, "publish", { expectedVersion: 3 }],
    [cancelAuction, "cancel", cancellation],
  ]) {
    const start = () => action(api, scope.userId, scope.organizationId, scope.resourceId);
    const first = start();
    const saved = first.store.confirm(input, 100, uuid);
    const signal = new AbortController().signal;

    await assert.rejects(first.submit(saved.key, saved.body, signal), /timeout/);
    const restored = start();
    const retry = restored.store.retry(saved.key, 200);

    assert.deepEqual(await restored.submit(retry.key, retry.body, signal), {
      version: input.expectedVersion + 1,
    });
    assert.deepEqual(requests.at(-2), requests.at(-1));
    assert.deepEqual(requests.at(-1), {
      method: "post",
      path: `/auctions/{id}/${operation}`,
      key: saved.key,
      body: input,
      params: { id: "lot" },
    });
  }

  assert.notEqual(requests[0].key, requests[2].key);
});

function tab() {
  const entries = new Map();

  return {
    entries,
    setItem: (key, value) => entries.set(key, value),
    getItem: (key) => entries.get(key) ?? null,
    removeItem: (key) => entries.delete(key),
  };
}

function open(storage, operation = "cancel", context = scope) {
  return commandIntent(
    storage,
    { ...context, operation },
    operation === "publish" ? publishBody : cancelBody,
    day,
  );
}

for (const operation of ["publish", "cancel"]) {
  test(`F3: ${operation} сохраняет запрос после потери ответа и перезагрузки`, () => {
    const storage = tab(),
      original = open(storage, operation);
    const body = operation === "publish" ? { expectedVersion: 4 } : cancellation;
    const first = original.confirm(body, 100, uuid);
    const receipts = new Map();
    let version = 4;

    function post(request) {
      if (receipts.has(request.key)) return receipts.get(request.key);
      assert.equal(request.body.expectedVersion, version, "VERSION_CONFLICT");
      const receipt = { version: ++version };

      receipts.set(request.key, receipt);

      return receipt;
    }

    post(first); // Ответ потерян после фиксации.
    const repeat = original.confirm(body, 200, assert.fail);

    assert.deepEqual(repeat, first);
    assert.deepEqual(post(repeat), { version: 5 });
    const reloaded = open(storage, operation);
    const saved = reloaded.inspect(300);

    assert.deepEqual(saved, first);
    const retry = reloaded.retry(saved.key, 400);

    assert.deepEqual(retry, first);
    assert.equal(post(retry), receipts.get(first.key));
    assert.equal(version, 5);
    reloaded.finish(first.key);
    assert.equal(reloaded.inspect(500), null);
  });
}

test("F3: причина и версия фиксируются до окончательного ответа", () => {
  const intent = open(tab());
  const input = { reason: `  ${cancellation.reason}  `, expectedVersion: 4 };
  const first = intent.confirm(input, 100, uuid);

  input.reason = "Нет товара";
  assert.deepEqual(first.body, cancellation);
  assert.deepEqual(intent.confirm(cancellation, 110, assert.fail), first);

  for (const changed of [input, { ...cancellation, expectedVersion: 5 }]) {
    assert.throws(() => intent.confirm(changed, 120, uuid), /предыдущей команды/);
  }

  intent.finish(first.key);
  const second = intent.confirm(input, 130, uuid);

  assert.notEqual(second.key, first.key);
  intent.finish(first.key);
  assert.deepEqual(intent.inspect(140), second);
  assert.equal(intent.retry(first.key, 140), null);
});

test("F3: изоляция пользователя, организации, лота, операции и вкладки", () => {
  const storage = tab();
  const first = open(storage).confirm(cancellation, 100, uuid);

  for (const other of [
    open(tab()),
    open(storage, "publish"),
    ...Object.keys(scope).map((field) => open(storage, "cancel", { ...scope, [field]: "other" })),
  ]) {
    assert.equal(other.inspect(200), null);
    assert.equal(other.retry(first.key, 200), null);
    other.finish(first.key);
  }

  assert.deepEqual(open(storage).retry(first.key, 300), first);
});

test("F3: срок считается от первой отправки, просроченный запрос недоступен для повтора", () => {
  const storage = tab();
  const first = open(storage).confirm(cancellation, 100, uuid);
  const reloaded = open(storage);

  assert.deepEqual(reloaded.confirm(cancellation, day + 99, assert.fail), first);

  for (const now of [day + 100, day + 101, 99]) {
    assert.deepEqual(reloaded.inspect(now), { status: "expired", key: first.key });
    assert.equal(reloaded.retry(first.key, now), null);
    assert.throws(() => reloaded.confirm(cancellation, now, uuid), /предыдущей команды/);
  }

  reloaded.finish(first.key); // Действие получило свежий снимок.
  assert.equal(reloaded.inspect(day + 200), null);
  assert.notEqual(reloaded.confirm(cancellation, day + 300, uuid).key, first.key);
});

test("F3: чужая или повреждённая запись и запрет записи в хранилище", () => {
  const storage = tab(),
    intent = open(storage);
  const first = intent.confirm(cancellation, 100, uuid);
  const [[name, raw]] = storage.entries;

  for (const invalid of [
    "{",
    "null",
    { name: "other" },
    { key: "invalid" },
    { createdAt: null },
    { body: { expectedVersion: 4 } },
    { body: { ...cancellation, unexpected: true } },
  ]) {
    storage.setItem(
      name,
      typeof invalid === "string" ? invalid : JSON.stringify({ ...JSON.parse(raw), ...invalid }),
    );
    assert.throws(() => intent.retry(first.key, 200));
    assert.throws(() => intent.confirm(cancellation, 200, uuid));
  }

  storage.entries.clear();

  storage.setItem = () => {
    throw Error("QuotaExceeded");
  };

  assert.throws(() => intent.confirm(cancellation, 200, uuid), /QuotaExceeded/);
  assert.equal(intent.inspect(300), null);
});
