import assert from 'node:assert/strict';
import test from 'node:test';
import { createSessionClient } from '../app/_providers/session-client.ts';
import { clearUserStorage } from '../src/features/sign-out/model/clear-user-storage.ts';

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

const queryKey = ['workspace', 'u', 'org', 'SELL'];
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

for (const status of [401, 403]) {
  test(`${status}: скрываем старые лоты, очищаем кэш, повторяем SSR только один раз`, async () => {
    const storage = tab();
    const events = [];
    const client = () =>
      createSessionClient(
        () => events.push('hide'),
        () => storage,
        () => events.push('reload'),
      );
    const intent = 'command:["u","org","bid","lot"]';
    storage.setItem(intent, 'pending');
    const first = client();
    first.setQueryData(queryKey, ['private']);
    first.setQueryData(['wallet', 'u', 'org'], '123');
    await deny(first, status);
    assert.deepEqual(first.getQueryCache().getAll(), []);
    assert.equal(storage.getItem(intent), 'pending');
    await deny(client(), status);
    assert.deepEqual(events, ['hide', 'reload', 'hide']);
    const restored = client();
    await restored.fetchQuery({ queryKey, queryFn: async () => [] });
    await deny(restored, status);
    assert.deepEqual(events.slice(-2), ['hide', 'reload']);
  });
}

test('При недоступном sessionStorage отказ закрывает экран без цикла; 500 не завершает сеанс', async () => {
  const events = [];
  const client = createSessionClient(
    () => events.push('hide'),
    () => {
      throw new Error();
    },
    () => events.push('reload'),
  );
  await deny(client, 500);
  assert.deepEqual(events, []);
  await deny(client, 403);
  assert.deepEqual(events, ['hide']);
});

test('Выход сбрасывает выбор компании и повторы чтения, сохраняя незавершённые команды', () => {
  const storage = tab();
  const own = ['u', 'wallet-reload:["u","org","lot"]', 'query-reload:["u","org","workspace"]'];
  const other = [
    'command:["u","org","bid","lot"]',
    'bid:u:org:lot',
    'unrelated',
    'user',
    'command:["user","org","bid","lot"]',
    'bid:user:org:lot',
  ];
  for (const key of [...own, ...other]) storage.setItem(key, 'value');
  clearUserStorage(storage, 'u');
  for (const key of own) assert.equal(storage.getItem(key), null);
  for (const key of other) assert.equal(storage.getItem(key), 'value');
});
