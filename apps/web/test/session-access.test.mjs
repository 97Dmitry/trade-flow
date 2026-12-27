import assert from "node:assert/strict";
import test from "node:test";
import { createSessionClient } from "../app/_providers/session-client.ts";
import { clearUserStorage } from "../src/features/sign-out/model/clear-user-storage.ts";

function tab() {
  const items = new Map();

  return {
    get length() {
      return items.size;
    },
    key: (i) => [...items.keys()][i] ?? null,
    setItem: (k, v) => items.set(k, v),
    getItem: (k) => items.get(k) ?? null,
    removeItem: (k) => items.delete(k),
  };
}

const queryKey = ["workspace", "u", "org", "SELL"];

async function deny(client, status) {
  await assert.rejects(
    client.fetchQuery({
      queryKey,
      queryFn: async () => {
        throw Object.assign(new Error(), { status });
      },
    }),
    { status },
  );
}

test("BASE-03: отказ операции не сбрасывает другую компанию и не перезагружает вкладку", async () => {
  const events = [];
  const client = createSessionClient(() => events.push("hide"));
  const other = ["wallet", "u", "other"];

  client.setQueryData(queryKey, ["private"]);
  client.setQueryData(other, "123");
  await deny(client, 403);
  await deny(client, 403);
  assert.equal(client.getQueryData(queryKey), undefined);
  assert.equal(client.getQueryData(other), "123");
  await deny(client, 500);
  assert.deepEqual(events, []);
  await deny(client, 401);
  assert.deepEqual(events, ["hide"]);
  assert.deepEqual(client.getQueryCache().getAll(), []);
});

test("Выход сбрасывает выбор компании и повторы чтения, сохраняя незавершённые команды", () => {
  const storage = tab();
  const own = ["u", 'wallet-reload:["u","org","lot"]', 'query-reload:["u","org","workspace"]'];
  const other = [
    'command:["u","org","bid","lot"]',
    "bid:u:org:lot",
    "unrelated",
    "user",
    'command:["user","org","bid","lot"]',
    "bid:user:org:lot",
  ];
  for (const key of [...own, ...other]) storage.setItem(key, "value");
  clearUserStorage(storage, "u");
  for (const key of own) assert.equal(storage.getItem(key), null);
  for (const key of other) assert.equal(storage.getItem(key), "value");
});
