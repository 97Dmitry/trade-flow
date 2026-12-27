import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { plan, requireChecks } from "../../scripts/lib/platform.mjs";
import { analyticsServices } from "../../scripts/lib/analytics-services.mjs";

test("Смена поколения меняет адрес чтения, обе группы остаются, доступы разделены", () => {
  const known = ["g0001", "g0002"];
  const spec = analyticsServices({ known, active: "g0002" });

  assert.equal(spec.api.environment.ANALYTICS_URL, "http://analytics-api-g0002:8090");

  for (const id of known) {
    const api = spec["analytics-api-" + id],
      consumer = spec["analytics-consumer-" + id];

    assert.equal(api.environment.CH_USER, "reader");
    assert.equal(consumer.environment.CH_USER, "writer");
    assert(!("KAFKA_PASSWORD" in api.environment));
    assert(!("ANALYTICS_KEY" in consumer.environment));
    assert.doesNotMatch(JSON.stringify([api, consumer]), /DATABASE_URL|DDL_PASSWORD|OPERATOR_DB/);
  }

  assert.deepEqual(analyticsServices({ known, active: null }).api.environment, {
    ANALYTICS_ENABLED: "false",
  });
  assert.throws(() => analyticsServices({ known, active: "g0003" }));
  assert.throws(() => analyticsServices({ known: ["../secret"], active: null }));
  assert.equal(requireChecks("3.1", plan("3.1")).get("test:analytics").size, 8);
});

test("BASE-08: версия, профиль и обязательные команды проверяются до старта стенда", () => {
  const core = plan("0");

  for (const required of [
    "test:integration",
    "demo:proof",
    "test:smoke",
    "test:e2e",
    "test:load",
  ]) {
    assert(core.includes(required));
    assert.throws(() =>
      requireChecks(
        "0",
        core.filter((c) => c !== required),
      ),
    );
  }

  assert.throws(() => plan("9.7"));

  for (const args of [
    [],
    ["--through", "unknown"],
    ["--smoke", "private"],
    ["--through", "0", "--skip"],
  ]) {
    const result = spawnSync(process.execPath, ["scripts/platform.mjs", ...args], {
      encoding: "utf8",
    });

    assert.equal(result.status, 2);
    assert.match(result.stderr, /blocked/);
  }
});
