import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { ApiError } from '../src/shared/api/index.ts';
import { commandIntent } from '../src/shared/lib/command-intent.ts';

const hooks = registerHooks({
  resolve(name, context, next) {
    return next(
      name === '@/shared/api' ? new URL('../src/shared/api/index.ts', import.meta.url).href : name,
      context,
    );
  },
});
const { walletAccess } = await import('../src/views/auction-details/model/wallet-access.ts');
const { bidAttempt } = await import('../src/features/place-bid/model/bid-attempt.ts');
hooks.deregister();

function tab() {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
}

test('Ставка: после потери ответа отказ в доступе при повторе сохраняет ключ и сумму', async () => {
  const storage = tab();
  const scope = { userId: 'u', organizationId: 'org', resourceId: 'lot', operation: 'bid' };
  const open = () => commandIntent(storage, scope, (body) => body, null);
  const original = open().confirm({ amountMinor: '10000' }, 100, () => crypto.randomUUID());
  const finish = () => open().finish(original.key);
  const lost = await bidAttempt(
    async () => {
      throw Error('timeout');
    },
    false,
    finish,
  );
  assert.equal(lost.status, 'retry');
  for (const status of [401, 403, 404]) {
    const retry = await bidAttempt(
      async () => {
        throw new ApiError(status, {});
      },
      true,
      finish,
    );
    assert.equal(retry.status, 'verify-access');
    assert.deepEqual(open().retry(original.key, 200), original);
    assert.throws(() => open().confirm({ amountMinor: '20000' }, 201, assert.fail));
  }
  const accepted = await bidAttempt(async () => ({ ordinal: 2 }), true, finish);
  assert.deepEqual(accepted, { status: 'accepted', receipt: { ordinal: 2 } });
  assert.equal(open().inspect(300), null);
  const rejected = await bidAttempt(
    async () => {
      throw new ApiError(403, {});
    },
    false,
    () => {},
  );
  assert.equal(rejected.status, 'rejected');
});

test('LIVE: 403 кошелька останавливает прежнюю сессию до reload; повтор не зацикливается', async () => {
  const storage = tab();
  const open = (org = 'a') => walletAccess('user', org, 'lot', () => storage);
  const calls = [];
  const deny = (error) => calls.push(error.status);
  const reload = () => calls.push('reload');
  const signal = new AbortController().signal;
  const forbidden = async (method, path) => {
    assert.deepEqual([method, path], ['get', '/wallet']);
    throw new ApiError(403, { message: 'Нет доступа' });
  };
  const check = (access) => assert.rejects(access.read(forbidden, signal, deny, reload), ApiError);
  await check(open());
  await check(open());
  await check(open('b'));
  assert.deepEqual(calls, [403, 'reload', 403, 403, 'reload']);
  open().verified(); // Сервер заново разрешил компанию и роль, снимок доступен.
  await check(open());
  assert.deepEqual(calls.slice(-2), [403, 'reload']);
  calls.length = 0;
  await check(
    walletAccess('user', 'a', 'lot', () => {
      throw Error('blocked');
    }),
  );
  assert.deepEqual(calls, [403]);
  await assert.rejects(
    open().read(forbidden, AbortSignal.abort(), assert.fail, assert.fail),
    ApiError,
  );
  await assert.rejects(
    open().read(
      async () => {
        throw new ApiError(500, {});
      },
      signal,
      assert.fail,
      assert.fail,
    ),
    ApiError,
  );
});
