require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { worker } = require("../../support/apps.cjs");

const { AppDataSource: db, UnitOfWork, metrics } = worker("@tradeflow/platform");
const { observeLedger } = worker("./dist/jobs/reconcile-ledger.job.js");

// Барьер перед первым полным чтением. Счётчик не зависит от результата запуска.
const snapshot = UnitOfWork.prototype.snapshot;
let scans = 0;
let mode;

UnitOfWork.prototype.snapshot = function (read, ...args) {
  return snapshot.call(
    this,
    async (manager) => {
      const query = manager.query.bind(manager);

      manager.query = async (sql, ...params) => {
        if (/\bFROM\s+wallets\s*\)\s+wallets\b/.test(sql)) {
          scans++;
          const [info] = await query(`
            SELECT
              pg_backend_pid() pid,
              current_setting('transaction_isolation') isolation,
              current_setting('transaction_read_only') ro
          `);

          assert.equal(info.isolation, "repeatable read");
          assert.equal(info.ro, "on");

          if (mode === "crash" || mode === "slow") {
            process.send({ barrier: true, pid: info.pid });
            const [command] = await once(process, "message");

            assert.equal(command, "release");
          }

          if (mode === "error") throw Error("Injected snapshot failure");
        }

        return query(sql, ...params);
      };

      return read(manager);
    },
    ...args,
  );
};

async function run() {
  db.setOptions({ poolSize: 1 });
  await db.initialize();

  try {
    process.send({ ready: true });

    for (;;) {
      [mode] = await once(process, "message");
      if (mode === "end") return;
      scans = 0;
      await observeLedger();
      const output = await metrics.registry.metrics();
      const values = Object.fromEntries(
        output
          .split("\n")
          .filter(
            (line) => line.startsWith("tf_reconcil") || line.startsWith("tf_ledger_discrepancies"),
          )
          .map((line) => line.split(" ")),
      );

      process.send({ scans, values });
    }
  } finally {
    await db.destroy();
  }
}

run()
  .then(() => process.disconnect())
  .catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
