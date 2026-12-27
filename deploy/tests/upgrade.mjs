import assert from "node:assert/strict";
import { load } from "../scripts/addons.mjs";
import { random, run } from "../scripts/local.mjs";
import {
  applications,
  checkImages,
  deploy,
  ready,
  revision,
  rollback,
} from "../scripts/release.mjs";
import { verifiedBackup } from "../scripts/backup.mjs";
import { ledger } from "../scripts/jobs.mjs";
import { history, preserved } from "./support.mjs";

function failingImage(c) {
  c.guard();
  assert(c.s.disposable && c.s.mode === "helm" && c.s.profile === "core");
  const parent = c.s.release.tag;

  assert.match(parent, /^tf-[0-9a-f]{16}-[0-9a-f]{12}$/);
  assert(parent.startsWith(`tf-${c.s.id}-`));
  const tag = `tf-${c.s.id}-${random(6)}`;
  const image = "tradeflow-cli:" + tag;

  run(
    "docker",
    [
      "build",
      "--pull=false",
      "--network=none",
      "--progress=quiet",
      "-t",
      image,
      "-f",
      "-",
      "deploy/tests/migrations",
    ],
    {
      input: `FROM tradeflow-cli:${parent}\nCOPY 9999_reject.sql /app/db/migrations/9999_reject.sql\n`,
    },
  );
  load(c, [image]);

  return { tag };
}

// KUBE-08. Pre-upgrade должен остановиться на ошибке транзакции до
// изменения Deployment. Сверяем причину отказа, а не только код Helm.
export async function upgrade(c) {
  assert(c.s.disposable && !c.s.paused && c.s.mode === "helm");
  const prior = { ...c.s.release, revision: revision(c) };
  const before = await history(c);

  assert(before.settlements > 0 && !before.testTable);
  const bad = failingImage(c);

  await verifiedBackup(c);
  assert.throws(() => applications(c, bad), /helm:/);
  const hook = c.get("job", "schema-migrate");

  assert(
    hook.status.failed &&
      hook.spec.template.spec.containers[0].image === "tradeflow-cli:" + bad.tag,
  );
  const log = c.kube(["logs", "job/schema-migrate"], { quiet: true });

  assert(
    log.includes("9999_reject.sql") && log.includes("TF_EXPECTED_MIGRATION_FAILURE"),
    "Причина сбоя миграции не подтверждена",
  );
  checkImages(c, prior);
  await ready(c);
  await ledger(c);
  preserved(before, await history(c));
  console.log("Сбой транзакции подтверждён. Прежний выпуск готов:", prior.tag);
  await deploy(c);
  const next = c.s.release;

  assert.notEqual(next.tag, prior.tag);
  assert.equal(c.get("job", "schema-migrate").status.succeeded, 1);
  preserved(before, await history(c));
  await rollback(c);
  assert.equal(c.s.release.tag, prior.tag);
  assert(c.s.release.revision > next.revision);
  preserved(before, await history(c));
  console.log(
    JSON.stringify({
      revisions: [prior.revision, next.revision, c.s.release.revision],
      settle: before.settlements,
      ledger: true,
    }),
  );
  console.log("TF-CHECK deploy/tests/upgrade.mjs#upgrade");
}
