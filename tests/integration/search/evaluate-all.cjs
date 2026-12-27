const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { assignments } = require("./corpus.cjs");

// Каждый порядок UUID получает отдельные БД, топики и поисковый индекс.
// Не потерять остальные измерения при провале порога на одном наборе.
const failed = [];

for (const name of assignments) {
  const run = spawnSync(
    process.execPath,
    ["tests/support/isolated-runner.cjs", "--search-evaluate", name],
    { stdio: "inherit" },
  );
  if (run.status !== 0) failed.push(name);
}

assert.deepEqual(failed, [], "SE-09: не все назначения UUID прошли проверку");
console.log("TF-CHECK tests/integration/search/evaluate.test.cjs#evaluate");
