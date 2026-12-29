import assert from "node:assert/strict";
import { basename } from "node:path";
import { open } from "../scripts/cluster.mjs";
import { head } from "../scripts/deploy-repository.mjs";
import { run, text } from "../scripts/local.mjs";
import {
  application,
  gitops,
  pauseGit,
  recoverGit,
  recoveryStatus,
  refresh,
  revertGit,
  sync,
  updateGit,
} from "../scripts/gitops.mjs";
import { applications, smoke } from "../scripts/release.mjs";
import { report } from "../scripts/report.mjs";
import { argoHeadlamp } from "./headlamp.mjs";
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

  if (phase === "submitted") {
    const argo = c.argo;

    c.argo = (args, options) => {
      const result = argo(args, options);
      if (args[0] === "patch" && result !== null && JSON.parse(args.at(-1)).operation)
        process.exit(75);

      return result;
    };
  }

  c.persist = () => {
    if (phase === "accepted" && !c.s.pendingGit) process.exit(75);

    if (
      (phase === "prepared" && c.s.pendingGit?.phase === phase) ||
      (phase === "retry" && c.s.pendingGit?.phase === "syncing")
    ) {
      persist();
      process.exit(75);
    }

    if (c.s.pendingGit?.phase === phase) process.exit(75);
    persist();
  };

  if (action === "recover") await recoverGit(c);
  else if (action === "release") await updateGit(c, { ...c.s.release, rollout: "verified-update" });
  else {
    assert.equal(action, "revert");
    await revertGit(c);
  }

  assert.fail("Не встретилась заданная фаза");
}

// Одноразовый отказ запуска Node только у мигратора тестового namespace.
// Временный ключ не затрагивает параметры подключения. Не читаем значения
// Secret и не меняем ни дерево A, ни восстанавливающий его коммит.
function migrationFault(c) {
  c.guard();
  assert(c.s.disposable && c.s.mode === "gitops" && c.s.profile === "core");
  const name = "tf-migrate";
  const field = "/data/NODE_OPTIONS";
  const value = Buffer.from("--tradeflow-invalid-option").toString("base64");
  const [owner, uid, version, exists] = c
    .kube(
      [
        "get",
        "secret",
        name,
        "-o",
        'go-template={{index .metadata.labels "tradeflow.local/id"}} {{.metadata.uid}} {{.metadata.resourceVersion}} {{if index .data "NODE_OPTIONS"}}yes{{else}}no{{end}}',
      ],
      { quiet: true },
    )
    .split(" ");

  assert(owner === c.s.id && uid && version && exists === "no");

  function patch(condition, operation) {
    c.kube(
      [
        "patch",
        "secret",
        name,
        "--type=json",
        "-p",
        JSON.stringify([
          { op: "test", path: "/metadata/uid", value: uid },
          { op: "test", ...condition },
          operation,
        ]),
      ],
      { quiet: true },
    );
  }

  patch({ path: "/metadata/resourceVersion", value: version }, { op: "add", path: field, value });

  return () => patch({ path: field, value }, { op: "remove", path: field });
}

function resumeCompensation(key, options, stop, published) {
  const c = open(key);
  const clear = migrationFault(c);

  try {
    assert.throws(
      () =>
        run(
          process.execPath,
          ["deploy/tests/gitops.mjs", "--interrupt", "recover", "failed"],
          options,
        ),
      /Argo CD: Failed/,
    );
  } finally {
    clear();
  }

  const r1 = open(key).s.pendingGit;
  const failed = application(c).status.operationState;
  const operationId = (op) => op.info.find((x) => x.name === "operationId").value;

  assert.equal(failed.phase, "Failed");
  assert.equal(operationId(failed.operation), r1.syncId);
  assert.equal(failed.operation.sync.revision, published.revision);
  assert.equal(failed.syncResult.revision, published.revision);
  assert(
    failed.syncResult.resources.some(
      (r) => r.name === "schema-migrate" && r.hookPhase === "Failed",
    ),
  );
  const before = hooks(c);

  stop("retry");
  const r2 = open(key).s.pendingGit;

  assert.equal(r2.phase, "syncing");
  assert.equal(r2.preceding, r1.syncId);
  assert.notEqual(r2.syncId, r1.syncId);
  assert.equal(r2.revision, published.revision);
  const between = application(c);

  assert(!between.operation);
  assert.equal(operationId(between.status.operationState.operation), r1.syncId);
  assert.deepEqual(head(c), published);
  assert.deepEqual(hooks(c), before);
  const status = JSON.parse(
    run(process.execPath, ["deploy/scripts/manage.mjs", "status"], options),
  );

  assert.equal(status.recovery.available, true, status.recovery.reason);
  assert.equal(status.recovery.stage, "retry");
  assert.equal(status.pendingGit.syncId, r2.syncId);
  assert.equal(status.argo.phase, "Failed");
  stop("submitted");
  const observed = application(c);

  assert.equal(
    operationId(observed.operation ?? observed.status.operationState.operation),
    r2.syncId,
  );
  assert.equal(open(key).s.pendingGit.syncId, r2.syncId);

  return r2.syncId;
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

  if (action === "recover") {
    stop("prepared");
    assert.equal(open(key).s.pendingGit.action, "recover");
    assert.deepEqual(head(c), previous);
    assert.equal(count(c), before);
  }

  stop("committed");
  const published = head(c);
  const waiting = open(key).s.pendingGit;

  assert.equal(waiting.phase, "prepared");
  assert.equal(waiting.tree, published.tree);
  assert.equal(published.parent, previous.revision);
  assert.equal(published.message, `TradeFlow ${action} ${waiting.id}`);
  assert.equal(count(c), before + 1);
  const retry =
    action === "recover" && !c.s.previous
      ? resumeCompensation(key, options, stop, published)
      : undefined;
  let completed;

  if (action !== "revert") {
    stop("synced");
    assert.equal(open(key).s.pendingGit.phase, "syncing");
    assert.equal(application(c).status.operationState.syncResult.revision, published.revision);
    completed = hooks(c);
  }

  if (action === "recover") {
    const id = open(key).s.pendingGit.syncId;

    stop("accepted");
    const observed = open(key).s.pendingGit;

    assert.equal(observed.phase, "synced");
    assert.equal(observed.syncId, id);
    assert.deepEqual(hooks(c), completed);
    assert.equal(count(c), before + 1);
  }

  run(
    process.execPath,
    [
      "deploy/scripts/manage.mjs",
      { release: "deploy", revert: "rollback", recover: "recover-git" }[action],
    ],
    options,
  );
  const resumed = open(key).s;

  assert.equal(resumed.pendingGit, undefined);
  assert.equal(resumed.release.revision, published.revision);
  if (action === "recover") {
    assert.deepEqual(resumed.previous, c.s.previous);
    assert.equal(resumed.release.tag, c.s.release.tag);
    assert.equal(resumed.candidate, undefined);
    assert.equal(rollout(c), c.s.release.rollout);
  } else assert.equal(resumed.previous.revision, previous.revision);
  assert.deepEqual(head(c), published);
  assert.equal(count(c), before + 1);
  if (completed) assert.deepEqual(hooks(c), completed);

  const { status } = application(c);

  assert.equal(status.health.status, "Healthy");
  assert.equal(status.sync.status, "Synced");
  assert.equal(status.sync.revision, published.revision);
  assert.equal(status.operationState.phase, "Succeeded");

  if (retry) {
    const op = status.operationState;

    assert.equal(op.operation.info.find((x) => x.name === "operationId").value, retry);
    assert.equal(status.history.filter((h) => h.revision === published.revision).length, 1);
    assert.equal(
      op.syncResult.resources.filter((r) => r.hookType && r.hookPhase === "Succeeded").length,
      2,
    );
    console.log("TF-CHECK deploy/tests/gitops.mjs#resumeCompensation");
  }

  for (const field of Object.keys(c.s)) if (!(field in resumed)) delete c.s[field];
  Object.assign(c.s, resumed);

  return c.s.release;
}

// Повреждаем только содержимое локального Git одноразового стенда. Chart
// в рабочей копии и штатный код публикации не получают тестовых флагов.
async function failedRelease(c, closed, financial) {
  c.guard();
  assert(c.s.disposable && c.s.mode === "gitops");
  const accepted = head(c);
  const before = count(c);
  const template = text("deploy/charts/tradeflow/templates/jobs/schema.yaml");
  const encode = (s) => Buffer.from(s).toString("base64");
  const original = encode(template);
  const broken = encode(template.replace('"db:migrate"', '"test:invalid-migration"'));

  assert.notEqual(broken, original);
  const argo = c.argo;

  c.argo = (args, options) => {
    if (options?.input?.includes(original))
      return argo(args, { ...options, input: options.input.replace(original, broken) });

    return argo(args, options);
  };

  try {
    await assert.rejects(updateGit(c, { ...c.s.release, rollout: "broken" }), /Argo CD: Failed/);
  } finally {
    c.argo = argo;
  }

  const failed = head(c);
  const firstAttempt = c.s.pendingGit.syncId;

  assert.equal(failed.parent, accepted.revision);
  assert.equal(c.s.release.revision, accepted.revision);
  assert.equal(recoveryStatus(c).stage, "PreSync");
  await assert.rejects(
    updateGit(c, { ...c.s.release, rollout: "must-not-run" }),
    /Argo CD: Failed/,
  );
  assert.notEqual(c.s.pendingGit.syncId, firstAttempt);
  assert.equal(c.s.pendingGit.target.rollout, "broken");
  assert.deepEqual(head(c), failed);
  assert.equal(recoveryStatus(c).stage, "PreSync");
  assert.equal(count(c), before + 1);
  const restored = resumeOperation(c, "recover");

  assert.equal(count(c), before + 2);
  assert.equal(head(c).tree, accepted.tree);
  assert.equal(head(c).parent, failed.revision);
  assert.equal(restored.revision, head(c).revision);
  preserved(closed, await history(c));
  assert.deepEqual(await hashes(c), financial);
  console.log(
    "KUBE-09",
    JSON.stringify({
      previous: c.s.previous?.revision ?? null,
      accepted: accepted.revision,
      failed: failed.revision,
      recovered: restored.revision,
      observed: application(c).status.sync.revision,
      tag: restored.tag,
      settlements: closed.settlements,
    }),
  );

  return restored;
}

// KUBE-09. Меняем только контролируемое поле в тестовом Deployment.
export async function gitopsRound(c) {
  c.guard();
  assert(c.s.disposable && c.s.mode === "gitops" && c.s.profile === "core");
  const first = await gitops(c);

  await argoHeadlamp(c);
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
  const closed = await until(
    "Один SETTLE до неудачного выпуска",
    async () => {
      const h = await history(c);

      return h.settlements === before.settlements + 1 && h;
    },
    160,
    6000,
  );

  assert.equal(closed.bids, before.bids + 2);
  const financial = await hashes(c);
  const deal = await inspectDb(c, "SELECT json_build_object('id', id) FROM deals;");

  assert.match(deal.id, /^[0-9a-f-]{36}$/);
  assert(!c.s.previous);
  const accepted = await failedRelease(c, closed, financial);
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
  assert.equal(c.s.previous.revision, accepted.revision);
  await failedRelease(c, closed, financial);
  console.log("TF-CHECK deploy/tests/gitops.mjs#failedRelease");

  await pauseGit(c);
  assert.equal(c.s.paused, true);
  assert.equal(c.s.previous?.revision, accepted.revision);
  await until(
    "Остановка PostgreSQL перед повторным запуском",
    () => !c.get("pods", "-l", "app=postgres").items.length,
    90,
  );
  const resumed = await gitops(c);

  assert.notEqual(resumed.revision, changed.revision);
  assert.equal(rollout(c), "verified-update");
  assert.equal(c.s.previous.revision, accepted.revision);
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
  assert.equal(count(c), 10); // шесть штатных изменений и две пары отказ + возврат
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
      dealId: deal.id,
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
