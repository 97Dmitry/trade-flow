const { spawn } = require("node:child_process");
const { once } = require("node:events");
const assert = require("node:assert/strict");
const { setTimeout: pause } = require("node:timers/promises");
const { worker: workerApp } = require("../../support/apps.cjs");
const { checkLeases } = require("../delivery/outbox.test.cjs");

exports.restartWorker = async (db, app, id) => {
  await checkLeases(app);
  const worker = spawn(process.execPath, [workerApp.resolve("./dist/main.js")], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  const exited = once(worker, "exit", { signal: AbortSignal.timeout(16000) });

  try {
    const deadline = Date.now() + 12000;

    while (
      (
        await db.query(`
          SELECT 1
          FROM outbox
          WHERE published_at IS NULL
          LIMIT 1
        `)
      ).length
    ) {
      assert.equal(worker.exitCode, null);
      assert(Date.now() < deadline, "Worker failed to drain queue");
      await pause(150);
    }

    assert.equal((await db.query(`SELECT * FROM deals WHERE auction_id = $1`, [id])).length, 1);
    assert.equal(
      (
        await db.query(
          `
            SELECT *
            FROM journal_transactions
            WHERE auction_id = $1
              AND kind = 'SETTLE'
          `,
          [id],
        )
      ).length,
      1,
    );
  } finally {
    worker.kill("SIGTERM");
    assert.deepEqual(await exited, [0, null]);
  }

  console.log("FAIL-02: SETTLING, отдельный worker, один SETTLE, очередь восстановлена");
  console.log("TF-CHECK tests/integration/failures/restart-worker.test.cjs#restartWorker");
};
