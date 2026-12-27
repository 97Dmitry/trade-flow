const { fixture } = require("../../support/auction-fixture.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { api } = require("../../support/apps.cjs");
const { afterRelease: injectAfterRelease } = require("../../support/after-release.cjs");

const { PgIdempotencyStore } = api("@tradeflow/platform");
const { snapshot, replay, changedLeader } = require("../../support/bid-proof.cjs");
const { checkSettlementRetry } = require("./settlement-retry.cjs");

let stage = "подготовка";

async function rollback(f, point) {
  stage = point;
  const first = await f.account("Первый участник");
  const next = await f.account("Второй участник");
  const id = await f.lot();

  assert.equal((await f.bid(first, id)).status, 201);
  const key = randomUUID();
  const submit = () => f.bid(next, id, "10500000", key);
  const before = await snapshot(f);
  const observer = await f.one("SELECT pg_backend_pid() pid");
  const afterRelease = point === "RELEASE";
  const target = afterRelease ? f.ledger : f.app.get(PgIdempotencyStore);
  const method = afterRelease ? "inTransaction" : "saveResult";
  const original = target[method];

  assert.equal(typeof original, "function");
  const failure = new Error(`Контрольный сбой после ${point}`);

  const failAtBoundary = async (m) => {
    // Проверяем фактическую точку сбоя на соединении команды, пока транзакция открыта.
    const [pending] = await m.query(
      `
        SELECT
          pg_backend_pid() pid,
          (
            SELECT http_status
            FROM idempotency_keys
            WHERE key = $2
          ) receipt,
          (
            SELECT count(*)::int
            FROM journal_transactions
            WHERE auction_id = $1
              AND kind = 'RELEASE'
          ) releases,
          (
            SELECT count(*)::int
            FROM journal_transactions
            WHERE auction_id = $1
              AND kind = 'HOLD'
          ) holds,
          (
            SELECT count(*)::int
            FROM outbox
            WHERE aggregate_id = $1
              AND stream = 'auction'
              AND version = 4
          ) events,
          (
            SELECT count(*)::int
            FROM integration_events
            WHERE aggregate_id = $1
              AND aggregate_version = 4
          ) facts,
          (
            SELECT count(*)::int
            FROM notifications
            WHERE resource_id = $1
              AND kind = 'OUTBID'
          ) notices,
          (
            SELECT count(*)::int
            FROM audit_log
            WHERE entity_id = $1
              AND action = 'BID_ACCEPTED'
          ) audits
      `,
      [id, key],
    );

    assert.notEqual(pending.pid, observer.pid);
    assert.equal(pending.receipt, 0);
    assert.equal(pending.releases, 1);
    assert.equal(pending.holds, afterRelease ? 1 : 2);
    assert.equal(pending.events, afterRelease ? 0 : 1);
    assert.equal(pending.facts, afterRelease ? 0 : 2);
    assert.equal(pending.notices, afterRelease ? 0 : 1);
    assert.equal(pending.audits, afterRelease ? 1 : 2);
    assert.deepEqual(await snapshot(f), before);
    throw failure;
  };

  target[method] = afterRelease ? injectAfterRelease(original, failAtBoundary) : failAtBoundary;

  try {
    await assert.rejects(submit, (error) => error === failure);
  } finally {
    target[method] = original;
  }

  stage = `состояние после отката ${point}`;
  assert.deepEqual(await snapshot(f), before);
  await f.verify();
  stage = `повтор после ${point}`;
  const accepted = await submit();

  await changedLeader(f, id, first, next, key, accepted);
  await replay(f, submit, accepted);
  await f.verify();
  console.log(
    `TF-CHECK tests/integration/failures/transaction-rollback.test.cjs#rollback:${point}`,
  );
  console.log(
    `EV-01 FIN-03 IDEM-01: откат после ${point}, успешная повторная команда и повтор квитанции`,
  );
}

async function main() {
  const f = await fixture();

  try {
    await rollback(f, "RELEASE");
    await rollback(f, "outbox");
    stage = "повтор расчёта";
    await checkSettlementRetry(f);
  } finally {
    await f.end();
  }
}

main().catch((error) => {
  console.error(`Ошибка проверки отката ставки: ${stage}`, error.stack?.slice(0, 800));
  process.exitCode = 1;
});
