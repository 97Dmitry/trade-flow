import assert from "node:assert/strict";
import { postgresJob, verifiedBackup } from "../scripts/backup.mjs";
import { job, ledger } from "../scripts/jobs.mjs";
import { random } from "../scripts/local.mjs";
import { keys, dbUrl, secret } from "../scripts/secrets.mjs";
import { history, preserved } from "./support.mjs";

// KUBE-04. Воспроизводим FIN-02 только в новой временной копии закрытого
// раунда. Приложение работает с исходной БД на протяжении всей проверки.
export async function discrepancy(c) {
  c.guard();
  assert(c.s.disposable && c.s.mode === "helm" && c.s.profile === "core" && !c.s.paused);
  const before = await history(c);

  assert(before.settlements > 0);
  const { id, digest } = c.s.verifiedBackup ?? (await verifiedBackup(c));

  assert.match(id, /^[a-f0-9]{12}$/);
  assert.match(digest, /^[a-f0-9]{64}$/);
  const db = "tf_copy_" + random(6);
  const role = "check-" + random(5);
  const url = dbUrl("tradeflow_app", keys(c).app, db);

  await postgresJob(
    c,
    "restore",
    `
printf '%s  %s\\n' ${digest} /backup/${id}.dump | sha256sum -c - >/dev/null
createdb --template=template0 ${db}
printf '{"created":true}'`,
    true,
  );

  try {
    await postgresJob(
      c,
      "restore",
      `
pg_restore --exit-on-error --single-transaction -d ${db} /backup/${id}.dump
printf '{"restored":true}'`,
      true,
    );
    secret(c, role, { TRADEFLOW_MODE: "demo", DATABASE_URL: url });

    try {
      await ledger(c, role);
      const fixture = await postgresJob(
        c,
        "restore",
        `psql -d ${db} -X -qAt -v ON_ERROR_STOP=1 <<'SQL'
WITH changed AS (
  UPDATE wallets
  SET available_minor = available_minor + 1
  WHERE current_database() = '${db}'
    AND current_database() LIKE 'tf_copy_%'
    AND id = (
      SELECT id
      FROM wallets
      ORDER BY id
      LIMIT 1
    )
  RETURNING id
)
SELECT json_build_object('rows', count(*))
FROM changed;
SQL`,
      );

      assert.equal(fixture.rows, 1);
      const check = await job(c, "ledger", {
        credentials: role,
        command: [
          "node",
          "-e",
          `
        const {spawnSync}=require('node:child_process');
        const check=()=> {
          const run=spawnSync(process.execPath,['apps/cli/dist/main.js','ledger:check'],{encoding:'utf8'});
          const {ok,discrepancies}=JSON.parse(run.stdout);
          return {status:run.status,ok,discrepancies};
        };
        console.log(JSON.stringify([check(),check()]));
      `,
        ],
      });
      // Один изменённый кошелёк нарушает два равенства FIN-02:
      // баланс компании с проводками и общая сумма с эмиссией.
      const discrepancies = { "FIN-01": 0, "FIN-02": 2, "FIN-03": 0, "FIN-04": 0 };

      assert.deepEqual(check, Array(2).fill({ status: 1, ok: false, discrepancies }));
      console.log(JSON.stringify({ isolatedReconciliation: check }));
    } finally {
      c.kube(["delete", "secret", "tf-" + role, "--wait=true"], { quiet: true });
    }
  } finally {
    await postgresJob(c, "restore", `dropdb ${db}\nprintf '{"removed":true}'`);
  }

  await ledger(c);
  preserved(before, await history(c));
  console.log("TF-CHECK deploy/tests/discrepancy.mjs#discrepancy");
}
