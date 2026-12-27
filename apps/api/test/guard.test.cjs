const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

test("Запрет подключения без изолированного окружения", () => {
  const env = {
    NODE_ENV: "test",
    TRADEFLOW_MODE: "demo",
    TF_RUN: "0123456789abcdef",
    TF_SECRET: "a".repeat(48),
    TF_PG_PORT: "5555",
    TF_REDIS_PORT: "6666",
  };
  const url = `postgresql://runner:${env.TF_SECRET}@127.0.0.1:5555/tf_test_${env.TF_RUN}`;
  const redis = `redis://:${env.TF_SECRET}@127.0.0.1:6666`;
  const check = (DATABASE_URL, REDIS_URL = redis) =>
    spawnSync(process.execPath, [require.resolve("../../../tests/support/database.cjs")], {
      env: { ...env, DATABASE_URL, REDIS_URL },
      encoding: "utf8",
    });

  assert.equal(check(url).status, 0);

  for (const DATABASE_URL of [
    "",
    "postgresql://localhost:5432/tradeflow",
    `${url}?host=other`,
    url.replace("127.0.0.1", "other"),
  ]) {
    const result = check(DATABASE_URL);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /Isolated test runner required/);
  }

  assert.equal(check(url, `${redis}?host=other`).status, 1);
});
