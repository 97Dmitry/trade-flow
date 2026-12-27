import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

export function verifyRestore(compose, runBinary, env) {
  const run = (...args) => compose("run", "--rm", "-T", "--no-deps", ...args);
  const ledger = () => JSON.parse(run("tools", "ledger:check"));
  const seed = () => JSON.parse(run("tools", "demo:seed"));
  const role = run("verify-role").trim();
  if (role === "TF-CHECK tests/integration/database/role.test.cjs#verify") console.log(role);

  const first = seed();

  assert.equal(first.accounts.length, 3);

  function checkSeed() {
    const second = seed();

    assert.equal(second.existing, true);
    assert(!("password" in second));
    assert.equal(second.auctionId, first.auctionId);
  }

  checkSeed();
  const expected = ledger();

  assert(expected.ok && expected.wallets === 3 && expected.auctions === 1);
  compose("down");
  compose("up", "--wait", "--wait-timeout", "120", "-d");
  checkSeed();
  assert.deepEqual(ledger(), expected);
  const dump = runBinary([
    "exec",
    "-T",
    "postgres",
    "pg_dump",
    "-Fc",
    "-U",
    "tradeflow",
    "tradeflow",
  ]);

  assert.equal(dump.subarray(0, 5).toString(), "PGDMP");
  compose("up", "-d", "--wait", "--wait-timeout", "60", "restore");
  runBinary(
    [
      "exec",
      "-T",
      "restore",
      "pg_restore",
      "--single-transaction",
      "--no-owner",
      "--no-acl",
      "-U",
      "restore_owner",
      "-d",
      env.RESTORE_DB,
    ],
    dump,
  );
  const check = [
    "run",
    "--rm",
    "-T",
    "--no-deps",
    "restore-check",
    "apps/cli/dist/main.js",
    "ledger:check",
  ];

  assert.deepEqual(JSON.parse(runBinary(check)), expected);
  run("restore-check", "apps/cli/test/restore.test.cjs");
  const broken = JSON.parse(runBinary(check, undefined, 1));

  assert(!broken.ok && broken.discrepancies["FIN-02"] > 0);
  assert.deepEqual(ledger(), expected);
  console.log("TF-CHECK scripts/restore.mjs#verifyRestore");
  console.log(
    "OPS-01: ограниченная роль, seed × 3, перезапуск с томом, восстановление, FIN-02 только в копии",
  );
}

// Не прикладываем дамп или ответ demo:seed к диагностике дочернего процесса.
export function binaryCompose(args, env) {
  return (command, input, expected = 0) => {
    const result = spawnSync("docker", [...args, ...command], {
      env,
      input,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["pipe", "pipe", "inherit"],
    });
    if (result.error) throw result.error;
    assert.equal(result.status, expected, `docker compose ${command[0]}`);

    return result.stdout;
  };
}
