const assert = require("node:assert/strict");
const test = require("node:test");
const { devtoolsConfig } = require("../dist/safety/devtools");

const local = {
  DEVTOOLS_ENABLED: "true",
  NODE_ENV: "development",
  TRADEFLOW_MODE: "demo",
  ALLOWED_ORIGINS: "http://127.0.0.1:18093",
  DEVTOOLS_PORT: "3003",
};
const container = "postgresql://tradeflow_app@postgres:5432/tradeflow";
const dev = "postgresql://tradeflow_app@127.0.0.1:55440/tradeflow_dev";
const isolated = "postgresql://tradeflow_app@127.0.0.1:55440/tf_test_0123456789abcdef";

function validate(url, overrides) {
  Object.assign(process.env, local, overrides);

  return devtoolsConfig(url);
}

test("DEV-01: процесс управления доступен только в локальном деморежиме", () => {
  assert.equal(validate(container).host, "0.0.0.0");
  assert.equal(validate(dev).host, "127.0.0.1");
  assert.equal(validate(isolated, { NODE_ENV: "test" }).host, "127.0.0.1");

  for (const overrides of [
    { DEVTOOLS_ENABLED: "false" },
    { NODE_ENV: "production" },
    { TRADEFLOW_MODE: "normal" },
    { ALLOWED_ORIGINS: "*" },
    { ALLOWED_ORIGINS: "http://0.0.0.0:18093" },
    { ALLOWED_ORIGINS: "http://127.0.0.1:18093,http://127.0.0.1:18094" },
    { DEVTOOLS_PORT: "65536" },
    { DEVTOOLS_PORT: "0" },
  ])
    assert.throws(() => validate(container, overrides));

  for (const url of [
    container.replace("tradeflow_app", "tradeflow"),
    container.replace("@postgres:", "@example.invalid:"),
    `${container}?host=example.invalid`,
    `${container}#test`,
    `${container}/other`,
    dev.replace("_dev", ""),
    isolated,
  ])
    assert.throws(() => validate(url));
});
