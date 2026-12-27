import assert from "node:assert/strict";
import { basename } from "node:path";
import { open } from "../scripts/cluster.mjs";
import { head } from "../scripts/deploy-repository.mjs";
import { run } from "../scripts/local.mjs";
import {
  application,
  gitops,
  pauseGit,
  refresh,
  revertGit,
  sync,
  updateGit,
} from "../scripts/gitops.mjs";
import { applications, smoke } from "../scripts/release.mjs";
import { report } from "../scripts/report.mjs";
import { history, inspectDb, isolated, preserved, until } from "./support.mjs";

const worker = (c) => c.get("deployment", "worker");
const rollout = (c) => worker(c).spec.template.metadata.annotations["tradeflow.local/rollout"];
const hashes = (c) =>
  inspectDb(
    c,
    `
      SELECT
        json_build_object(
          'ledger',
          (
            SELECT
              md5(
                string_agg(
                  to_jsonb(t)::text,
                  ','
                  ORDER BY id
                )
              )
            FROM journal_transactions t
          ),
          'lines',
          (
            SELECT
              md5(
                string_agg(
                  to_jsonb(e)::text,
                  ','
                  ORDER BY transaction_id, line_no
                )
              )
            FROM journal_entries e
          ),
          'balances',
          (
            SELECT
              md5(
                string_agg(
                  to_jsonb(w)::text,
                  ','
                  ORDER BY org_id
                )
              )
            FROM wallets w
          )
        );
    `,
  );

const hooks = (c) => ["schema-migrate", "check-ready"].map((n) => c.get("job", n).metadata.uid);
const git = (c, args) =>
  c.argo(["exec", "deployment/deploy-git", "--", "git", "-C", "/repo/tradeflow.git", ...args], {
    quiet: true,
  });
const count = (c) => Number(git(c, ["rev-list", "--count", "HEAD"]));

async function interrupt(action, phase) {
  const c = open();

  assert(c.s.disposable && c.s.mode === "gitops" && c.s.profile === "core");
  const persist = c.persist;

  c.persist = () => {
    if (c.s.pendingGit?.phase === phase) process.exit(75);
    persist();
  };

  if (action === "release") await updateGit(c, { ...c.s.release, rollout: "verified-update" });
  else {
    assert.equal(action, "revert");
    await revertGit(c);
  }

  assert.fail("Не встретилась заданная фаза");
}

// Каждый повтор заново читает файл владельца и работает в новом процессе.
export function resumeOperation(c, action) {
  c.guard();
  assert(c.s.disposable && c.s.mode === "gitops");
  const key = basename(c.dir).slice(".env.tf-kind-".length);
  const options = { env: { TF_KIND: key }, timeout: 700000 };
  const previous = head(c);
  const before = count(c);
  const stop = (phase) =>
    assert.throws(
      () =>
        run(process.execPath, ["deploy/tests/gitops.mjs", "--interrupt", action, phase], options),
      /:\s*75\b/,
    );

  stop("committed");
  const published = head(c);
  const waiting = open(key).s.pendingGit;

  assert.equal(waiting.phase, "prepared");
  assert.equal(waiting.tree, published.tree);
  assert.equal(published.parent, previous.revision);
  assert.equal(published.message, `TradeFlow ${action} ${waiting.id}`);
  assert.equal(count(c), before + 1);
  let completed;

  if (action === "release") {
    stop("synced");
    assert.equal(open(key).s.pendingGit.phase, "syncing");
    assert.equal(application(c).status.operationState.syncResult.revision, published.revision);
    completed = hooks(c);
  }

  run(
    process.execPath,
    ["deploy/scripts/manage.mjs", action === "release" ? "deploy" : "rollback"],
    options,
  );
  const resumed = open(key).s;

  assert.equal(resumed.pendingGit, undefined);
  assert.equal(resumed.release.revision, published.revision);
  assert.equal(resumed.previous.revision, previous.revision);
  assert.deepEqual(head(c), published);
  assert.equal(count(c), before + 1);
  if (completed) assert.deepEqual(hooks(c), completed);

  const { status } = application(c);

  assert.equal(status.health.status, "Healthy");
  assert.equal(status.sync.status, "Synced");
  assert.equal(status.sync.revision, published.revision);
  assert.equal(status.operationState.phase, "Succeeded");
  for (const field of Object.keys(c.s)) if (!(field in resumed)) delete c.s[field];
  Object.assign(c.s, resumed);

  return c.s.release;
}

// KUBE-09. Меняем только контролируемое поле в тестовом Deployment.
export async function gitopsRound(c) {
  c.guard();
  assert(c.s.disposable && c.s.mode === "gitops" && c.s.profile === "core");
  const first = await gitops(c);

  assert.throws(() => applications(c, first));
  assert.deepEqual(
    JSON.parse(c.helm(["list", "-o", "json"])).map((r) => r.name),
    ["local-data"],
  );
  const initial = hooks(c);

  await sync(c, first.revision);
  assert(
    hooks(c).every((id, i) => id !== initial[i]),
    "При повторной синхронизации не выполнялись Job",
  );
  const before = await history(c);
  const sale = await smoke(c);
  const changed = resumeOperation(c, "release");

  assert.notEqual(changed.revision, first.revision);
  assert.equal(rollout(c), "verified-update");
  const deployment = worker(c);
  const previous = deployment.spec.revisionHistoryLimit;

  assert.equal(previous, 3);
  c.kube([
    "patch",
    "deployment",
    "worker",
    "--type=merge",
    "-p",
    JSON.stringify({
      metadata: { resourceVersion: deployment.metadata.resourceVersion },
      spec: { revisionHistoryLimit: 2 },
    }),
  ]);
  assert.equal(worker(c).spec.revisionHistoryLimit, 2);
  refresh(c);
  await until(
    "Argo CD заметил дрейф worker",
    () => {
      const { status } = application(c);

      return (
        status.sync.status === "OutOfSync" &&
        status.resources.some(
          (r) => r.kind === "Deployment" && r.name === "worker" && r.status === "OutOfSync",
        )
      );
    },
    75,
  );
  console.log("Argo CD: OutOfSync (worker)");
  await sync(c, changed.revision);
  assert.equal(worker(c).spec.revisionHistoryLimit, previous);
  const closed = await until(
    "Один SETTLE до revert",
    async () => {
      const h = await history(c);

      return h.settlements === before.settlements + 1 && h;
    },
    160,
    6000,
  );

  assert.equal(closed.bids, before.bids + 2);
  const financial = await hashes(c);

  await pauseGit(c);
  assert.equal(c.s.paused, true);
  assert.equal(c.s.previous?.revision, first.revision);
  await until(
    "Остановка PostgreSQL перед повторным запуском",
    () => !c.get("pods", "-l", "app=postgres").items.length,
    90,
  );
  const resumed = await gitops(c);

  assert.notEqual(resumed.revision, changed.revision);
  assert.equal(rollout(c), "verified-update");
  assert.equal(c.s.previous.revision, first.revision);
  const rolled = resumeOperation(c, "revert");
  const commits = [first.revision, changed.revision, resumed.revision, rolled.revision];

  assert.equal(new Set(commits).size, 4);
  assert.equal(rollout(c), first.rollout);
  preserved(closed, await history(c));
  assert.deepEqual(await hashes(c), financial);
  assert.equal(application(c).status.sync.status, "Synced");
  const followup = await updateGit(c, { ...rolled, rollout: "after-recovery" });

  assert.equal(rollout(c), "after-recovery");
  assert.equal(head(c).parent, rolled.revision);
  assert.equal(head(c).revision, followup.revision);
  assert.equal(count(c), 6); // создание, обновление, пауза, запуск, возврат, новый выпуск
  git(c, [
    "-c",
    "user.name=test",
    "-c",
    "user.email=test@localhost",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "external change",
  ]);
  const other = head(c);

  await assert.rejects(updateGit(c, { ...followup, rollout: "must-not-run" }), /Посторонний HEAD/);
  assert.deepEqual(head(c), other);
  assert.equal(c.s.release.revision, followup.revision);
  assert.equal(c.s.pendingGit, undefined);
  assert.equal(rollout(c), "after-recovery");
  assert.deepEqual(await hashes(c), financial);
  preserved(closed, await history(c));
  console.log("TF-CHECK deploy/tests/gitops.mjs#resumeOperation");
  report(c, "revert");
  console.log(
    JSON.stringify({
      auctionId: sale.auctionId,
      commits: [...commits, followup.revision],
      drift: "OutOfSync",
      restored: "Synced",
      settlements: closed.settlements,
      ledger: true,
    }),
  );
  console.log("TF-CHECK deploy/tests/gitops.mjs#gitopsRound");
}

if (import.meta.main) {
  if (process.argv[2] === "--interrupt") await interrupt(process.argv[3], process.argv[4]);
  else if (process.argv.length === 3 && process.argv[2] === "--existing" && process.env.TF_KIND)
    await gitopsRound(open());
  else {
    assert.equal(process.argv.length, 2);
    await isolated("core", { mode: "gitops" }, gitopsRound);
  }
}
