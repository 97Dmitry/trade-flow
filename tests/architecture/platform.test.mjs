import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { plan, requireChecks } from "../../scripts/lib/platform.mjs";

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
