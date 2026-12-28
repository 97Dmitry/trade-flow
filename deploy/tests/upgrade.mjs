import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { basename } from "node:path";
import { twoBuilds } from "../../tests/e2e/previous-build.mjs";
import { build } from "../scripts/images.mjs";
import { load } from "../scripts/addons.mjs";
import { random, run } from "../scripts/local.mjs";
import { base, checkImages, deploy, ready, revision, rollback } from "../scripts/release.mjs";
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
  // Только одноразовый образ с заведомо неуспешной миграцией.
  const gate = `
    const timeout = setTimeout(() => process.exit(74), 90000);
    process.once('SIGUSR2', () => {
      clearTimeout(timeout);
      process.argv.splice(1, 0, 'apps/cli/dist/main.js');
      require('./apps/cli/dist/main.js');
    });
    console.log('TF_WAIT_FOR_STATUS');
  `;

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
      input: `FROM tradeflow-cli:${parent}\nCOPY 9999_reject.sql /app/db/migrations/9999_reject.sql\nENTRYPOINT ${JSON.stringify(["node", "-e", gate, "--"])}\n`,
    },
  );
  const web = "tradeflow-web:" + tag;

  run("docker", ["tag", "tradeflow-web:" + parent, web]);
  load(c, [image, web]);

  return { tag, source: c.s.release.source };
}

// Helm выполняется синхронно. Внешний наблюдатель проверяет файл, когда
// одновременно готовы обе реплики, а не после завершения обновления.
async function overlap(c, asset, change) {
  await observe(
    c,
    ["deploy/tests/observe-web.mjs", new URL(asset.url).pathname, asset.sha],
    change,
  );
}

async function observe(c, [script, ...args], change) {
  const key = basename(c.dir).slice(".env.tf-kind-".length);
  const watcher = spawn(process.execPath, [script, key, ...args], {
    stdio: ["ignore", "inherit", "inherit"],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, KUBECONFIG: "/dev/null" },
  });
  const result = once(watcher, "exit");

  try {
    await change(c);
    const [code] = await result;

    assert.equal(code, 0, `Не прошло наблюдение: ${script}`);
  } finally {
    if (watcher.exitCode === null) watcher.kill();
  }
}

export async function pendingUpgrade(c, tag) {
  await observe(c, ["deploy/tests/observe-helm.mjs", tag], () =>
    assert.rejects(deploy(c), /helm:/),
  );
  console.log("TF-CHECK deploy/tests/upgrade.mjs#pendingUpgrade");
}

export async function webUpgrade(c, session, prior, before, foreign) {
  c.s.candidate = build(c, "second");
  c.persist();
  let next;

  await twoBuilds(
    base(c),
    session,
    async (asset) => {
      await overlap(c, asset, deploy);
      next = c.s.release;
      assert.notEqual(next.tag, prior.tag);
      assert.equal(c.get("job", "schema-migrate").status.succeeded, 1);
      preserved(before, await history(c));
    },
    (asset) => overlap(c, asset, rollback),
    foreign,
  );
  console.log("TF-CHECK deploy/tests/upgrade.mjs#webUpgrade");

  return next;
}

// KUBE-08. Pre-upgrade должен остановиться на ошибке транзакции до
// изменения Deployment. Сверяем причину отказа, а не только код Helm.
export async function upgrade(c, session, foreign) {
  assert(c.s.disposable && !c.s.paused && c.s.mode === "helm");
  const prior = { ...c.s.release, revision: revision(c) };
  const before = await history(c);

  assert(before.settlements > 0 && !before.testTable);
  const bad = failingImage(c);

  c.s.candidate = bad;
  await pendingUpgrade(c, bad.tag);
  assert.equal(revision(c), prior.revision + 2, "--atomic уже восстановил предыдущий выпуск");
  assert.equal(c.s.transition, undefined);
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
  let next;

  if (session) next = await webUpgrade(c, session, prior, before, foreign);
  else {
    await deploy(c);
    next = c.s.release;
    await rollback(c);
  }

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
