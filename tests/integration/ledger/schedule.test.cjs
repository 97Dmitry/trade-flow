require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { fixture } = require("../../support/auction-fixture.cjs");

async function ask(child, command) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const opts = { signal: controller.signal };
    const message = Promise.race([
      once(child, "message", opts),
      once(child, "exit", opts).then(() => {
        throw Error("Unexpected worker exit");
      }),
    ]);
    if (command) child.send(command);

    return (await message)[0];
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}

async function verifySchedule() {
  const f = await fixture();
  const children = new Set();

  async function start() {
    const child = fork(require.resolve("./schedule-worker.cjs"));

    children.add(child);
    child.once("exit", () => children.delete(child));
    assert.ok((await ask(child)).ready);

    return child;
  }

  const stop = async (child) => {
    const done = once(child, "exit");

    child.kill("SIGKILL");
    await done;
  };

  const count = async () => (await f.one("SELECT count(*)::int n FROM ledger_reconciliations")).n;

  const clock = async () => {
    const { seconds } = await f.one("SELECT extract( second FROM clock_timestamp() )::int seconds");
    if (seconds > 52) await delay((61 - seconds) * 1000);
  };

  try {
    const [a, b] = await Promise.all([start(), start()]);
    const buyer = await f.account("Покупатель");
    const now = Date.now();

    f.clock(now - 200000);
    const closing = await f.lot();

    f.clock(now - 160000);
    const open = await f.lot();

    await clock();
    const stalled = await ask(a, "crash");

    assert.ok(stalled.barrier);
    const busy = await ask(b, "check");

    assert.equal(busy.scans, 0);
    assert.equal(busy.values['tf_reconcile_skips_total{reason="busy"}'], "1");
    assert.equal(await count(), 0);
    await stop(a);
    const c = await start();
    const retry = await ask(b, "slow");

    assert.ok(retry.barrier);
    assert.notEqual(retry.pid, stalled.pid);
    const started = performance.now();

    assert.equal((await ask(c, "check")).scans, 0);
    assert.equal((await f.bid(buyer, open)).status, 201);
    f.clock(now);
    assert.ok(await f.closeNext());
    assert.equal((await f.inspect(closing)).status, "UNSOLD");
    assert.ok(await f.closeNext());
    assert.equal((await f.inspect(open)).status, "SOLD");
    await f.verify();
    await delay(Math.max(0, 61000 - (performance.now() - started)));
    assert.equal((await ask(c, "check")).scans, 0);
    assert.equal((await ask(b, "release")).scans, 1);
    assert.equal(await count(), 1);
    const result = await f.one(`
      SELECT outcome, finished_at - started_at > interval '60 seconds' AS slow
      FROM ledger_reconciliations
    `);

    assert.deepEqual(result, { outcome: "ok", slow: true });
    await f.rows(`
      INSERT INTO ledger_reconciliations
      SELECT
        job_name,
        slot_start - interval '31 days',
        started_at - interval '31 days',
        finished_at - interval '31 days',
        outcome,
        version,
        discrepancies
      FROM ledger_reconciliations
    `);
    assert.equal(await count(), 2);
    await clock();
    const pair = await Promise.all([ask(b, "check"), ask(c, "check")]);

    assert.equal(pair[0].scans + pair[1].scans, 1);
    const previous = await ask(c, "check");
    const next = await ask(b, "check");

    assert.equal(previous.scans + next.scans, 0);
    assert.equal(await count(), 2);
    assert.equal(
      (
        await f.one(`
          SELECT count(*)::int n
          FROM ledger_reconciliations
          WHERE slot_start < now() - interval '30 days'
        `)
      ).n,
      0,
    );
    const stamp = "tf_reconciled_timestamp_seconds";

    assert.ok(Number(next.values[stamp]) > 0);
    assert.equal(previous.values[stamp], next.values[stamp]);
    assert.ok(Number(next.values['tf_reconcile_skips_total{reason="completed"}']) >= 1);
    // Новые независимые фикстуры в одноразовой БД, доступной только isolated-runner.
    await f.rows(
      `
        DELETE FROM ledger_reconciliations
        WHERE slot_start = date_trunc('minute', now(), 'UTC')
      `,
    );
    const error = await ask(c, "error");

    assert.equal(error.scans, 1);
    assert.equal(error.values.tf_reconcile_errors_total, "1");
    assert.equal(
      (
        await f.one(`
          SELECT outcome
          FROM ledger_reconciliations
          ORDER BY slot_start DESC
          LIMIT 1
        `)
      ).outcome,
      "error",
    );
    await f.rows("DELETE FROM ledger_reconciliations WHERE outcome = 'error'");
    await f.rows(`UPDATE wallets SET available_minor = available_minor + 1 WHERE org_id = $1`, [
      buyer.orgId,
    ]);

    try {
      const bad = await ask(b, "check");
      const peer = await ask(c, "check");

      assert.equal(bad.scans, 1);
      assert.equal(peer.scans, 0);

      for (const { values } of [bad, peer]) {
        assert.ok(Number(values['tf_ledger_discrepancies{invariant="FIN-02"}']) > 0);
        assert.ok(Number(values.tf_reconciled_clean_timestamp_seconds) < Number(values[stamp]));
      }

      assert.equal(bad.values[stamp], peer.values[stamp]);
      assert.equal(
        (
          await f.one(`
            SELECT outcome
            FROM ledger_reconciliations
            ORDER BY slot_start DESC
            LIMIT 1
          `)
        ).outcome,
        "mismatch",
      );
    } finally {
      await f.rows("UPDATE wallets SET available_minor = available_minor - 1 WHERE org_id = $1", [
        buyer.orgId,
      ]);
    }

    await f.verify();
    console.log(
      "BASE-05: два worker, один проход, SIGKILL, >60 секунд, ошибка, FIN-02 и метрики обеих реплик",
    );
    console.log("TF-CHECK tests/integration/ledger/schedule.test.cjs#verifySchedule");
  } finally {
    await Promise.all([...children].map(stop));
    await f.end();
  }
}

verifySchedule().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
