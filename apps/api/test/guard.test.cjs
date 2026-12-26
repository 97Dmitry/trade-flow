const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

test('Запрет подключения без изолированного окружения', () => {
  for (const DATABASE_URL of [
    '',
    'postgresql://localhost:5432/tradeflow',
    'postgresql://runner@127.0.0.1:5555/tf_test_0123456789abcdef?host=other',
  ]) {
    const result = spawnSync(process.execPath, ['test/integration/setup.js'], {
      env: { NODE_ENV: 'test', DATABASE_URL },
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Isolated test runner required/);
  }
});

test('CLI не использует адрес БД по умолчанию', () => {
  const result = spawnSync(process.execPath, ['dist/src/tools/cli.js', 'demo:round'], {
    env: {},
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DATABASE_URL required/);
});
