require("./database.cjs");
const assert = require("node:assert/strict");
const { api } = require("./apps.cjs");

const { UnitOfWork } = api("@tradeflow/platform");

// Синхронизация внутри транзакций. Фикстура резервирует отдельное соединение для наблюдений.
class TestUnit extends UnitOfWork {
  async run(work) {
    return super.run(async (m) => {
      if (this.gate) await this.gate(m);

      return work(m);
    });
  }

  async race(...commands) {
    const pids = new Set();
    const { promise, resolve, reject } = Promise.withResolvers();
    const timer = setTimeout(() => reject(new Error("Barrier timed out")), 4000);

    this.gate = async (m) => {
      const [{ pid }] = await m.query("SELECT pg_backend_pid() pid");

      pids.add(pid);

      if (pids.size === commands.length) {
        this.gate = null;
        resolve();
      }

      await promise;
    };

    try {
      const done = await Promise.allSettled(commands.map((fn) => Promise.resolve().then(fn)));
      const error = done.find((x) => x.status === "rejected");
      if (error) throw error.reason;
      assert.equal(pids.size, commands.length);

      return done.map((x) => x.value);
    } finally {
      clearTimeout(timer);
      this.gate = null;
    }
  }
}

module.exports = { TestUnit };
