import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { documents } from "./render.mjs";
import { random, text } from "./local.mjs";
import { bootstrap, applyTo, edge } from "./argo-bootstrap.mjs";
import { confirmHead, head, needsCommit, prepare, publish } from "./deploy-repository.mjs";
import {
  base,
  candidate,
  checkImages,
  ready,
  infrastructure,
  data,
  migrationHistory,
} from "./release.mjs";
import { verifiedBackup } from "./backup.mjs";
import { ledger, publishAssets } from "./jobs.mjs";

const app = "applications.argoproj.io/tradeflow";

export function application(c) {
  assert.equal(c.s.mode, "gitops");

  return JSON.parse(c.argo(["get", app, "-o", "json"]));
}

function patch(c, change, allowFailure = false) {
  return c.argo(["patch", app, "--type=merge", "-p", JSON.stringify(change)], {
    quiet: true,
    allowFailure,
  });
}

export function refresh(c) {
  patch(c, { metadata: { annotations: { "argocd.argoproj.io/refresh": "hard" } } });
}

export function stateOf(a) {
  return {
    phase: a.status?.operationState?.phase,
    health: a.status?.health?.status,
    sync: a.status?.sync?.status,
    revision: a.status?.sync?.revision,
    errors: a.status?.conditions?.map((x) => x.type),
  };
}

function selected(c, a) {
  assert.equal(a.spec.project, "tradeflow");
  assert.equal(a.spec.destination.namespace, c.s.namespace);
  assert.equal(a.spec.destination.server, "https://kubernetes.default.svc");
  assert.equal(a.spec.source.repoURL, "git://deploy-git:9418/tradeflow.git");
  assert.equal(a.spec.source.targetRevision, "main");
  assert.equal(a.spec.source.path, "deploy/charts/tradeflow");
  if (c.s.pendingGit?.uid)
    assert.equal(a.metadata.uid, c.s.pendingGit.uid, "Сменился владелец Application");
}

function identifier(operation) {
  const ids = operation?.info?.filter((x) => x.name === "operationId") ?? [];

  assert(ids.length <= 1, "Неоднозначный ID синхронизации");

  return ids[0]?.value;
}

// Только терминальный результат именно нашей операции. Таймаут, Error
// контроллера и отсутствие наблюдений требуют сначала выяснить исход.
function failure(op, intent) {
  assert(op?.phase === "Failed" && Number.isFinite(Date.parse(op.finishedAt)));
  assert.equal(identifier(op.operation), intent.syncId);
  assert.equal(op.operation.sync?.revision, intent.revision);
  assert.equal(op.syncResult?.revision, intent.revision);
  const resources = op.syncResult.resources;

  assert(Array.isArray(resources) && resources.length);
  const migration = resources.find((r) => r.name === "schema-migrate" && r.hookType === "PreSync");
  if (migration?.hookPhase === "Failed") return "PreSync";
  assert.equal(migration?.hookPhase, "Succeeded");
  if (
    resources.some(
      (r) => r.name === "check-ready" && r.hookType === "PostSync" && r.hookPhase === "Failed",
    )
  )
    return "PostSync";
  assert(resources.some((r) => r.status === "SyncFailed"));

  return "rollout";
}

function priorFailure(op, intent) {
  return {
    id: intent.syncId,
    revision: intent.revision,
    stage: failure(op, intent),
    finishedAt: op.finishedAt,
  };
}

function inspectRecovery(c, checking = () => {}, observed) {
  checking("Не подтверждены стенд, режим GitOps и принятый выпуск");
  c.guard();
  const { mode, profile, release, paused, pendingGit: intent } = c.s;

  assert(mode === "gitops" && profile === "core" && !paused && release);
  checking("Неполный план обновления или нет подтверждённой копии A");
  const recovering = intent?.action === "recover";
  const failed = recovering ? intent.failed : intent;

  assert(failed?.action === "release" && failed.phase === "syncing");
  assert.match(failed.id, /^[a-f0-9]{24}$/);
  assert.match(failed.syncId, /^[a-f0-9]{24}$/);
  assert.match(failed.revision, /^[a-f0-9]{40}$/);
  assert.match(failed.parent, /^[a-f0-9]{40}$/);
  assert.match(failed.tree, /^[a-f0-9]{40}$/);
  assert(failed.uid && failed.parent === release.revision && failed.revision !== failed.parent);
  assert(failed.target?.tag && failed.target.rollout);
  assert.match(failed.backup.id, /^[a-f0-9]{12}$/);
  assert.match(failed.backup.digest, /^[a-f0-9]{64}$/);
  assert(failed.backup.tag === release.tag && failed.backup.schema.length);
  checking("Не удалось прочитать HEAD локального Git");
  const current = head(c);

  checking("Не подтверждены UID, источник и назначение Application");
  const a = observed ?? application(c);

  selected(c, a);
  assert.equal(a.metadata.uid, failed.uid);
  assert(a.metadata.resourceVersion && !a.metadata.deletionTimestamp);
  const desired = documents(
    text("deploy/argocd/application.yaml").replace("TARGET_NAMESPACE", c.s.namespace),
  )[0];

  assert.deepEqual(a.spec.source, desired.spec.source);
  assert.deepEqual(a.spec.destination, desired.spec.destination);
  assert.deepEqual(a.spec.syncPolicy, desired.spec.syncPolicy);
  assert(!a.spec.sources?.length);
  const op = a.status?.operationState;

  checking("HEAD, дерево или родитель не соответствуют сохранённому плану");
  if (recovering) {
    assert.deepEqual(intent.target, release);
    assert.match(intent.id, /^[a-f0-9]{24}$/);
    assert.match(intent.tree, /^[a-f0-9]{40}$/);
    assert.equal(intent.parent, failed.revision);
    assert.equal(intent.uid, failed.uid);
    assert(["prepared", "committed", "syncing", "synced"].includes(intent.phase));
    assert.equal(Boolean(intent.syncId), ["syncing", "synced"].includes(intent.phase));
    assert.equal(Boolean(intent.revision), intent.phase !== "prepared");

    if (current?.revision !== failed.revision) {
      confirmHead(c, intent, current);

      if (intent.syncId) {
        checking("Не подтверждён исход собственной синхронизации возврата");
        assert.match(intent.syncId, /^[a-f0-9]{24}$/);
        assert.match(intent.preceding, /^[a-f0-9]{24}$/);
        assert.notEqual(intent.syncId, intent.preceding);
        assert.notEqual(intent.syncId, failed.syncId);
        assert.equal(intent.revision, current.revision);
        assert([failed.revision, current.revision].includes(a.status?.sync?.revision));

        if (a.operation) {
          assert.equal(identifier(a.operation), intent.syncId);
          assert.equal(a.operation.sync?.revision, intent.revision);
        }

        if (identifier(op?.operation) === intent.syncId) {
          assert.equal(op.operation.sync?.revision, intent.revision);
          assert(["Running", "Succeeded", "Failed"].includes(op.phase));
          if (intent.phase === "synced") assert.equal(op.phase, "Succeeded");
          if (op.phase === "Failed") failure(op, intent);

          if (op.phase === "Succeeded") {
            assert.equal(op.syncResult?.revision, intent.revision);
            assert(Number.isFinite(Date.parse(op.finishedAt)));
          }

          return { failed, stage: "resume" };
        }

        assert.equal(intent.phase, "syncing");

        if (intent.preceding !== failed.syncId) {
          checking(
            "Не подтверждён предыдущий отказ возврата на том же SHA: проверьте ID и результат Argo CD",
          );
          assert.equal(a.status.sync.revision, intent.revision);
          const proof = priorFailure(op, { syncId: intent.preceding, revision: intent.revision });

          if (intent.priorFailure) assert.deepEqual(proof, intent.priorFailure);
          else {
            // Старый файл оставлял только preceding. Требуем также точный
            // источник и параметры запроса локального оператора.
            assert.equal(op.operation.initiatedBy?.username, "local-operator");
            assert.deepEqual(op.operation.sync.syncOptions, ["FailOnSharedResource=true"]);
            assert(!op.operation.sync.prune);
          }

          return { failed, stage: a.operation ? "resume" : "retry" };
        }

        assert(!intent.priorFailure);
      }
    } else {
      assert.equal(intent.phase, "prepared");
      confirmHead(c, failed, current);
    }
  } else confirmHead(c, failed, current);
  checking("Есть активная или чужая синхронизация Application");
  assert(
    !a.operation || (recovering && intent.syncId && identifier(a.operation) === intent.syncId),
  );
  assert([failed.revision, current.revision].includes(a.status?.sync?.revision));
  checking("Нет подтверждённого терминального отказа собственной синхронизации B");

  const stage = failure(op, failed);
  if (recovering) assert.equal(intent.stage, stage);

  return { failed, stage: a.operation ? "resume" : stage };
}

export function recoveryStatus(c) {
  const pending = c.s.pendingGit;
  if (!["release", "recover"].includes(pending?.action))
    return { available: false, reason: "Нет неудачного обновления принятого выпуска" };
  if (pending.action === "release" && ["prepared", "committed"].includes(pending.phase))
    return { available: false, reason: "Синхронизация не подтверждена, продолжите k8s:deploy" };

  let reason;

  try {
    const { stage } = inspectRecovery(c, (message) => {
      reason = message;
    });

    const instruction =
      stage === "retry"
        ? "Отказ предыдущей попытки подтверждён. Продолжите сохранённый syncId: pnpm k8s:recover-git"
        : "Требуется проверка копии и схемы перед возвратом";

    return { available: true, stage, reason: instruction };
  } catch {
    return { available: false, reason };
  }
}

export function compatibleSchema(backup, required, actual) {
  const message =
    "Не подтверждена совместимость схемы A: сохраните копию и проверьте миграции до продолжения";

  assert(Array.isArray(required) && required.length, message);
  assert.deepEqual(required, backup.schema, message);
  assert.deepEqual(actual, required, message);
}

export async function recoverGit(c) {
  const { failed, stage } = inspectRecovery(c);
  const { backup } = failed;
  const record = JSON.parse(text(join(c.dir, `backup-${backup.id}.json`)));

  assert.equal(record.cluster, c.s.id);
  assert.equal(record.id, backup.id);
  assert.equal(record.tag, backup.tag);
  assert.equal(record.digest, backup.digest);
  assert.deepEqual(record.metadata.schema, backup.schema);
  if (c.s.pendingGit.action === "release")
    prepare(c, "recover", c.s.release, { failed, stage, uid: failed.uid });

  // До запуска проверочных Job решение уже сохранено. На повторе проверяем
  // фактическую схему и байты исходной копии, даже если commit уже опубликован.
  const { schema, applied } = await migrationHistory(c, c.s.release, backup);

  compatibleSchema(backup, schema, applied);
  inspectRecovery(c);

  return continueGit(c, "recover");
}

function startSync(c, revision, paused, id) {
  let previous = application(c);

  for (let n = 0; n < 5; n++) {
    selected(c, previous);
    const pending = c.s.pendingGit;

    if (pending?.action === "recover") {
      assert.equal(revision, pending.revision);
      assert.equal(id, pending.syncId);
      // Проверяем именно ту версию Application, по которой ниже делаем CAS.
      inspectRecovery(c, undefined, previous);
    }

    const running = previous.operation;
    const observed = previous.status?.operationState;
    const operationId = id ?? random(12);

    if (running) {
      assert(
        identifier(running) === operationId && running.sync?.revision === revision,
        "Чужая синхронизация ещё выполняется",
      );

      return operationId;
    }

    if (identifier(observed?.operation) === operationId) {
      assert.equal(observed.operation.sync?.revision, revision, "Синхронизация другой ревизии");

      return operationId;
    }

    if (pending) {
      assert(
        pending.phase !== "synced" &&
          (identifier(observed?.operation) ?? null) === pending.preceding,
        "Посторонняя синхронизация Application",
      );
      assert(
        !previous.status?.sync?.revision ||
          [pending.parent, revision].includes(previous.status.sync.revision),
        "Выбрана посторонняя ревизия",
      );
      confirmHead(c, pending);
    }

    const updated = patch(
      c,
      {
        metadata: {
          resourceVersion: previous.metadata.resourceVersion,
          annotations: { "argocd.argoproj.io/refresh": "hard" },
        },
        operation: {
          initiatedBy: { username: "local-operator" },
          info: [{ name: "operationId", value: operationId }],
          sync: { revision, prune: paused, syncOptions: ["FailOnSharedResource=true"] },
        },
      },
      true,
    );
    if (updated !== null) return operationId;

    // Контроллер мог успеть обновить status после чтения Application.
    const current = application(c);

    assert.equal(current.metadata.uid, previous.metadata.uid);
    assert.deepEqual(current.spec, previous.spec);
    assert.notEqual(
      current.metadata.resourceVersion,
      previous.metadata.resourceVersion,
      "Контроллер отклонил операцию",
    );
    previous = current;
  }

  throw Error("Конкурентное изменение Application");
}

export async function sync(c, revision, { paused = false, id } = {}) {
  assert.match(revision, /^[a-f0-9]{40}$/);
  const operationId = startSync(c, revision, paused, id);
  const start = performance.now();
  let last = "";

  while (performance.now() - start < 260000) {
    const a = application(c);

    selected(c, a);
    assert(
      !a.operation ||
        (identifier(a.operation) === operationId && a.operation.sync?.revision === revision),
      "Посторонняя синхронизация",
    );
    const op = a.status?.operationState;
    const state = stateOf(a);

    if (last !== JSON.stringify(state)) {
      last = JSON.stringify(state);
      console.log("Argo CD", last);
    }

    if (identifier(op?.operation) === operationId) {
      assert.equal(op.operation.sync?.revision, revision, "Синхронизация другой ревизии");
      if (["Failed", "Error"].includes(op.phase))
        throw Error("Ошибка операции Argo CD: " + op.phase);

      if (
        op.phase === "Succeeded" &&
        !a.operation &&
        op.syncResult?.revision === revision &&
        state.sync === "Synced" &&
        state.health === "Healthy" &&
        state.revision === revision
      ) {
        const hooks = (op.syncResult.resources ?? []).filter((r) => r.hookType);

        if (!paused) {
          for (const [name, type] of [
            ["schema-migrate", "PreSync"],
            ["check-ready", "PostSync"],
          ])
            assert(
              hooks.some(
                (h) => h.name === name && h.hookType === type && h.hookPhase === "Succeeded",
              ),
              `Нет успешной Job ${type}`,
            );
        }

        return state;
      }
    }

    await delay(1600);
  }

  throw Error("Истекло время ожидания Argo CD: " + last);
}

export async function checkAssets(c) {
  const get = (path) =>
    fetch(base(c) + path, { signal: AbortSignal.timeout(5000), redirect: "manual" });
  const page = await get("/login");

  assert.equal(page.status, 200, "Не получена страница входа");
  const asset = (await page.text()).match(/src="(\/_next\/static\/[^"]+\.js(?:\?[^"]*)?)"/)?.[1];

  assert(asset, "Нет ссылки на клиентский JS");
  const res = await get(asset);

  assert(
    res.ok &&
      /javascript/i.test(res.headers.get("content-type")) &&
      (await res.arrayBuffer()).byteLength > 0,
    "Недоступна клиентская статика",
  );
}

async function accept(c, release, revision, previous = c.s.previous) {
  checkImages(c, release);
  await ready(c);
  await checkAssets(c);
  await ledger(c, "ledger", release.tag);
  if (c.s.pendingGit) confirmHead(c, c.s.pendingGit);
  else assert.equal(head(c)?.revision, revision);

  const a = application(c);

  selected(c, a);
  const s = stateOf(a);

  assert(
    !a.operation &&
      s.health === "Healthy" &&
      s.phase === "Succeeded" &&
      s.sync === "Synced" &&
      s.revision === revision,
  );

  if (c.s.pendingGit) {
    assert.equal(identifier(a.status.operationState.operation), c.s.pendingGit.syncId);
    assert.equal(a.status.operationState.operation.sync.revision, revision);
    assert.equal(a.status.operationState.syncResult.revision, revision);
    for (const name of ["schema-migrate", "check-ready"])
      assert(
        a.status.operationState.syncResult.resources.some(
          (r) => r.name === name && r.hookPhase === "Succeeded",
        ),
      );
  }

  c.s.release = { ...release, revision };
  c.s.paused = false;
  c.s.previous = previous;
  delete c.s.pauseRevision;
  delete c.s.candidate;
  delete c.s.pendingGit;
  c.persist();

  return c.s.release;
}

function applyApplication(c) {
  applyTo(
    c.argo,
    documents(text("deploy/argocd/application.yaml").replace("TARGET_NAMESPACE", c.s.namespace)),
  );
}

export async function continueGit(c, action) {
  c.guard();
  const pending = c.s.pendingGit;

  assert(pending && pending.action === action, "Сначала завершите прерванную операцию GitOps");
  if (action === "recover") inspectRecovery(c);

  const paused = action === "pause";
  // Собственный коммит возможен только после успешной публикации статики.
  if (!paused && needsCommit(c, pending)) await publishAssets(c, pending.target);
  if (action === "recover") inspectRecovery(c);

  const revision = publish(c, pending);
  if (action === "initial" && !pending.uid) applyApplication(c);

  const a = application(c);

  selected(c, a);
  const observed = a.status?.operationState;
  if (action === "recover") inspectRecovery(c, undefined, a);

  const retry =
    !a.operation &&
    pending.syncId &&
    observed?.phase === "Failed" &&
    identifier(observed.operation) === pending.syncId;

  if (retry) {
    const proof = priorFailure(observed, pending);
    if (action === "recover") pending.priorFailure = proof;
  }

  // Новый ID допустим только после однозначного отказа собственного sync.
  if (!pending.syncId || retry) {
    assert(!a.operation, "Выполняется посторонняя синхронизация");
    Object.assign(pending, {
      uid: a.metadata.uid,
      preceding: identifier(observed?.operation) ?? null,
      syncId: random(12),
      phase: "syncing",
    });
    c.persist();
  }

  await sync(c, revision, { paused, id: pending.syncId });
  confirmHead(c, pending);
  pending.phase = "synced";
  c.persist();
  if (!paused)
    return accept(
      c,
      pending.target,
      revision,
      ["release", "revert"].includes(action) ? c.s.release : c.s.previous,
    );
  edge(c, pending.target, true);
  if (c.s.provisioned) data(c, true);
  confirmHead(c, pending);
  c.s.paused = true;
  c.s.pauseRevision = revision;
  delete c.s.pendingGit;
  c.persist();
}

export async function gitops(c) {
  assert.equal(c.s.mode, "gitops");
  const pending = c.s.pendingGit;

  if (pending) {
    assert(["initial", "resume"].includes(pending.action), "Повторите прерванную команду GitOps");

    return continueGit(c, pending.action);
  }

  if (c.s.release && !c.s.paused) await verifiedBackup(c);
  infrastructure(c);
  const release = c.s.release ?? { ...candidate(c), rollout: "initial" };

  await bootstrap(c, release);

  if (c.s.pauseRevision || !release.revision) {
    const action = c.s.pauseRevision ? "resume" : "initial";

    prepare(c, action, release);

    return continueGit(c, action);
  }

  assert.equal(head(c)?.revision, release.revision, "Посторонний HEAD в Git стенда");
  await publishAssets(c, release);
  await sync(c, release.revision);

  return accept(c, release, release.revision);
}

export async function updateGit(c, next) {
  assert(c.s.mode === "gitops" && !c.s.paused && c.s.release);

  if (!c.s.pendingGit) {
    assert.equal(head(c)?.revision, c.s.release.revision, "Посторонний HEAD в Git стенда");
    const record = await verifiedBackup(c);
    const a = application(c);

    selected(c, a);
    assert(!a.operation && a.metadata.uid, "Активная или неизвестная синхронизация");
    const { id, digest, tag, metadata } = record;

    prepare(c, "release", next, {
      uid: a.metadata.uid,
      backup: { id, digest, tag, schema: metadata.schema },
    });
  }

  return continueGit(c, "release");
}

export async function revertGit(c) {
  assert(c.s.mode === "gitops" && c.s.previous && !c.s.paused);

  if (!c.s.pendingGit) {
    assert.equal(head(c)?.revision, c.s.release.revision, "Посторонний HEAD в Git стенда");
    await verifiedBackup(c);
    prepare(c, "revert", c.s.previous);
  }

  return continueGit(c, "revert");
}

export async function pauseGit(c) {
  assert.equal(c.s.mode, "gitops");
  if (c.s.paused) return;

  if (c.s.release) {
    if (!c.s.pendingGit) prepare(c, "pause", c.s.release);

    return continueGit(c, "pause");
  }

  assert(!c.s.pendingGit, "Сначала завершите создание GitOps");
  if (c.s.provisioned) data(c, true);
  c.s.paused = true;
  c.persist();
}
