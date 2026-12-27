import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { documents } from "./render.mjs";
import { random, text } from "./local.mjs";
import { bootstrap, applyTo, edge } from "./argo-bootstrap.mjs";
import { confirmHead, head, needsCommit, prepare, publish } from "./deploy-repository.mjs";
import { candidate, checkImages, ready, infrastructure, data } from "./release.mjs";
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
  return operation?.info?.find((x) => x.name === "operationId")?.value;
}

function startSync(c, revision, paused, id) {
  let previous = application(c);

  for (let n = 0; n < 5; n++) {
    selected(c, previous);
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

    const pending = c.s.pendingGit;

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
    assert(!a.operation || identifier(a.operation) === operationId, "Посторонняя синхронизация");
    const op = a.status?.operationState;
    const state = stateOf(a);

    if (last !== JSON.stringify(state)) {
      last = JSON.stringify(state);
      console.log("Argo CD", last);
    }

    if (op?.operation?.info?.some((x) => x.name === "operationId" && x.value === operationId)) {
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

async function accept(c, release, revision, previous = c.s.previous) {
  checkImages(c, release);
  await ready(c);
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
  if (c.s.pendingGit)
    assert.equal(identifier(a.status.operationState.operation), c.s.pendingGit.syncId);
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
  const paused = action === "pause";
  // Собственный коммит возможен только после успешной публикации статики.
  if (!paused && needsCommit(c, pending)) await publishAssets(c, pending.target);

  const revision = publish(c, pending);
  if (action === "initial" && !pending.uid) applyApplication(c);

  const a = application(c);

  selected(c, a);
  const observed = a.status?.operationState;

  // Новый ID допустим только после однозначного отказа собственного sync.
  if (
    !pending.syncId ||
    (!a.operation &&
      ["Failed", "Error"].includes(observed?.phase) &&
      identifier(observed.operation) === pending.syncId)
  ) {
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
    await verifiedBackup(c);
    prepare(c, "release", next);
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
