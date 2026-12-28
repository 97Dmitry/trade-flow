import assert from "node:assert/strict";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { create } from "../scripts/cluster.mjs";
import { random } from "../scripts/local.mjs";
import { postgresJob } from "../scripts/backup.mjs";
import { report } from "../scripts/report.mjs";

export async function isolated(profile, options, action) {
  const server = createServer();

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();

  server.close();
  await once(server, "close");
  const scenario = options.mode === "gitops" ? "gitops" : profile;
  const c = create({ ...options, profile, port, disposable: true }, "test" + scenario + random(4));

  try {
    assert(!c.s.release && c.s.disposable);

    return await action(c);
  } catch (error) {
    try {
      report(c, "failure");
    } catch {
      console.error("Снимок состояния недоступен");
    }

    throw error;
  } finally {
    c.destroy();
  }
}

export async function until(label, check, seconds = 45, interval = 750) {
  const end = performance.now() + seconds * 1000;

  do {
    const value = await check();
    if (value) return value;
    await delay(interval);
  } while (performance.now() < end);

  throw Error(`Не выполнено условие: ${label}`);
}

export function inspectDb(c, sql) {
  return postgresJob(
    c,
    "inventory",
    `psql -X -qAt -v ON_ERROR_STOP=1 <<'SQL'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
${sql}
COMMIT;
SQL`,
  );
}

// Контрольные суммы строк позволяют проверить сохранность уже завершённых
// интервалов, даже если за время обновления закончилось ещё несколько.
export async function history(c) {
  return inspectDb(
    c,
    `
      SELECT
        json_build_object(
          'settlements',
          (
            SELECT count(*)
            FROM journal_transactions
            WHERE kind = 'SETTLE'
          ),
          'schema',
          (
            SELECT
              json_agg(
                name
                ORDER BY name
              )
            FROM schema_migrations
          ),
          'deals',
          (
            SELECT
              coalesce(
                json_agg(
                  md5(to_jsonb(d)::text)
                  ORDER BY id
                ),
                '[]'
              )
            FROM deals d
          ),
          'bids',
          (
            SELECT count(*)
            FROM bids
          ),
          'checks',
          (
            SELECT
              coalesce(
                json_agg(
                  md5(to_jsonb(r)::text)
                  ORDER BY slot_start
                ),
                '[]'
              )
            FROM ledger_reconciliations r
            WHERE outcome = 'ok'
              AND finished_at IS NOT NULL
          ),
          'errors',
          (
            SELECT count(*)
            FROM ledger_reconciliations
            WHERE outcome <> 'ok'
          ),
          'testTable',
          to_regclass('public.tf_test_forbidden') IS NOT NULL
        );
    `,
  );
}

export function preserved(before, after) {
  assert(before.deals.length > 0 && before.checks.length > 0);
  assert.equal(before.errors, 0);
  assert.equal(after.errors, 0);
  assert.equal(before.settlements, before.deals.length);
  for (const field of ["deals", "bids", "settlements", "schema"])
    assert.deepEqual(after[field], before[field], field);
  assert(
    before.checks.every((x) => after.checks.includes(x)),
    "Изменилась история сверок",
  );
  assert.equal(after.testTable, false);
}

export function running(c, role) {
  return c
    .get("pods", "-l", "app=" + role)
    .items.filter(
      (p) =>
        !p.metadata.deletionTimestamp &&
        p.status.conditions?.some((x) => x.type === "Ready" && x.status === "True"),
    );
}
