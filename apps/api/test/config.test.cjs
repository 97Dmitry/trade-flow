const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateRuntime } = require('../dist/src/core/config');

test('Конфигурация: HTTP только на loopback в demo, пароли БД не отражаются в ошибках', () => {
  const env = {
    DATABASE_URL: 'postgresql://db/t',
    REDIS_URL: 'redis://redis',
    ALLOWED_ORIGINS: 'https://example.test',
  };
  assert.equal(validateRuntime('api', env).port, 3001);
  assert.throws(() => validateRuntime('api', { ...env, ALLOWED_ORIGINS: 'http://127.0.0.1:8080' }));
  assert.doesNotThrow(() =>
    validateRuntime('api', {
      ...env,
      TRADEFLOW_MODE: 'demo',
      ALLOWED_ORIGINS: 'http://127.0.0.1:8080',
    }),
  );
  for (const entry of [
    { API_PORT: '1e2' },
    { LOGIN_LIMIT: '0' },
    { BID_LIMIT: '-1' },
    { ALLOWED_ORIGINS: 'https://example.test/path' },
    { ALLOWED_ORIGINS: 'http://example.test' },
    { TRUST_PROXY_IP: 'yes' },
    { TYPEORM_LOGGING: 'true' },
    { DATABASE_URL: 'postgresql://someone:private@db' },
    { REDIS_URL: 'https://private' },
  ]) {
    assert.throws(
      () => validateRuntime('api', { ...env, ...entry }),
      (error) => !error.message.includes('private'),
    );
  }
});
