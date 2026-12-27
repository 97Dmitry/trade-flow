import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { random } from "../scripts/local.mjs";
import { postgresJob } from "../scripts/backup.mjs";
import { inspectDb, running, until } from "./support.mjs";

// Только тестовая миграция выделенной одноразовой БД. Счётчики не сбрасываются.
export async function statistics(c) {
  assert(c.s.disposable && c.s.mode === "helm" && c.s.profile === "core");
  await postgresJob(
    c,
    "inventory",
    `psql -X -qAt -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
COMMIT;
SELECT '{"enabled":true}';
SQL`,
  );
}

function scans(c, id) {
  assert.match(id, /^[0-9a-f-]{36}$/);

  return inspectDb(
    c,
    `
      SELECT
        json_build_object(
          'calls',
          (
            SELECT json_object_agg(queryid::text, calls)
            FROM pg_stat_statements
            WHERE dbid = (
                SELECT oid
                FROM pg_database
                WHERE datname = current_database()
              )
              AND userid = 'tradeflow_app'::regrole
              AND query LIKE 'SELECT count(*)::int total FROM (%'
              AND query LIKE '%) problems'
          ),
          'slots',
          (
            SELECT count(*)
            FROM ledger_reconciliations
            WHERE job_name = 'ledger'
          ),
          'last',
          (
            SELECT max(finished_at)
            FROM ledger_reconciliations
            WHERE outcome = 'ok'
          ),
          'now',
          clock_timestamp(),
          'endsAt',
          (
            SELECT ends_at
            FROM auctions
            WHERE id = '${id}'
          ),
          'deals',
          (
            SELECT count(*)
            FROM deals
            WHERE auction_id = '${id}'
          ),
          'settles',
          (
            SELECT count(*)
            FROM journal_transactions
            WHERE auction_id = '${id}'
              AND kind = 'SETTLE'
          ),
          'errors',
          (
            SELECT count(*)
            FROM ledger_reconciliations
            WHERE outcome <> 'ok'
          )
        );
    `,
  );
}

function update(c, deployment, minReadySeconds, rollout) {
  assert(c.s.disposable && c.s.mode === "helm");
  assert.equal(deployment.metadata.annotations["meta.helm.sh/release-name"], "tradeflow");
  const patch = {
    metadata: { uid: deployment.metadata.uid },
    spec: {
      minReadySeconds,
      template: { metadata: { annotations: { "tradeflow.local/rollout": rollout } } },
    },
  };

  c.kube(["patch", "deployment/worker", "--type=merge", "-p", JSON.stringify(patch)]);
}

// KUBE-04. Увеличиваем только время готовности новой ревизии в тесте,
// чтобы пересечение гарантированно покрывало полную минуту и срок лота.
export async function rolling(c, { auctionId, endsAt }) {
  const old = c.get("deployment", "worker");

  assert.equal(old.spec.replicas, 1);
  assert.equal(old.spec.strategy.type, "RollingUpdate");
  const [current] = running(c, "worker");

  assert(current);
  assert(Number.isFinite(endsAt) && endsAt > Date.now() + 25000);
  const marker = random(8);

  update(c, old, 170, marker);

  try {
    const both = await until("работают обе ревизии worker", () => {
      const pods = running(c, "worker");

      return (
        pods.length === 2 &&
        pods.some((x) => x.metadata.uid === current.metadata.uid) &&
        pods.some((x) => x.metadata.annotations["tradeflow.local/rollout"] === marker) &&
        pods
      );
    });
    const ids = both.map((p) => p.metadata.uid).sort();
    const first = await scans(c, auctionId);

    assert.equal(first.deals, 0);
    assert.equal(first.settles, 0);
    assert.equal(Object.keys(first.calls ?? {}).length, 4);
    const seconds = Math.max(
      68,
      Math.ceil((Date.parse(first.endsAt) - Date.parse(first.now)) / 1000) + 4,
    );

    assert(seconds < 150, "Срок лота выходит за окно обновления");
    console.log("Пересечение ревизий worker, секунд до контрольной выборки:", seconds);
    await wait(seconds * 1000);
    const last = await until(
      "закрытие лота и новая плановая сверка",
      async () => {
        const values = await scans(c, auctionId);

        return values.deals && values.slots > first.slots && values;
      },
      20,
      1500,
    );
    const after = running(c, "worker");

    assert.deepEqual(after.map((x) => x.metadata.uid).sort(), ids);
    assert(after.every((p) => p.status.containerStatuses.every((x) => x.restartCount === 0)));
    assert.equal(last.deals, 1);
    assert.equal(last.settles, 1);
    assert.equal(last.errors, 0);
    const slots = last.slots - first.slots;
    const delta = Object.keys(first.calls).map((k) => last.calls[k] - first.calls[k]);

    assert(slots >= 1 && Date.parse(last.last) > Date.parse(first.last));
    assert.deepEqual(delta, Array(4).fill(slots));
    console.log(
      JSON.stringify({
        workerReplicas: ids.length,
        slots,
        sqlScans: delta,
        cleanAt: last.last,
        deals: last.deals,
        settle: last.settles,
      }),
    );
  } finally {
    const live = c.get("deployment", "worker");

    assert.equal(live.spec.template.metadata.annotations["tradeflow.local/rollout"], marker);
    update(
      c,
      old,
      old.spec.minReadySeconds,
      old.spec.template.metadata.annotations["tradeflow.local/rollout"],
    );
    c.kube(["rollout", "status", "deployment/worker", "--timeout=90s"]);
  }

  console.log("TF-CHECK deploy/tests/rolling.mjs#rolling");
}
