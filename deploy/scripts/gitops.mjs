import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { documents } from "./render.mjs";
import { text } from "./local.mjs";
import { bootstrap, applyTo, edge } from "./argo-bootstrap.mjs";
import { commit, commitPause, revert } from "./deploy-repository.mjs";
import { candidate, checkImages, ready, infrastructure, data } from "./release.mjs";
import { verifiedBackup } from "./backup.mjs";
import { ledger } from "./jobs.mjs";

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

function startSync(c, revision, paused) {
  let previous = application(c);

  for (let n = 0; n < 5; n++) {
    assert.equal(previous.spec.project, "tradeflow");
    assert.equal(previous.spec.destination.namespace, c.s.namespace);
    assert.equal(previous.spec.destination.server, "https://kubernetes.default.svc");
    assert.equal(previous.spec.source.repoURL, "git://deploy-git:9418/tradeflow.git");
    assert(!previous.operation, "Предыдущая синхронизация ещё выполняется");
    const operationId = String(previous.metadata.resourceVersion);
    const updated = patch(
      c,
      {
        metadata: {
          resourceVersion: operationId,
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
    assert.notEqual(current.metadata.resourceVersion, operationId, "Контроллер отклонил операцию");
    previous = current;
  }

  throw Error("Конкурентное изменение Application");
}

export async function sync(c, revision, { paused = false } = {}) {
  assert.match(revision, /^[a-f0-9]{40}$/);
  const operationId = startSync(c, revision, paused);
  const start = performance.now();
  let last = "";

  while (performance.now() - start < 260000) {
    const a = application(c);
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
  await sync(c, revision);
  checkImages(c, release);
  await ready(c);
  c.s.release = { ...release, revision };
  c.s.paused = false;
  await ledger(c);
  c.s.previous = previous;
  delete c.s.pauseRevision;
  delete c.s.candidate;
  c.persist();

  return c.s.release;
}

export async function gitops(c) {
  assert.equal(c.s.mode, "gitops");
  if (c.s.release && !c.s.paused) await verifiedBackup(c);
  infrastructure(c);
  const release = c.s.release ?? { ...candidate(c), rollout: "initial" };

  await bootstrap(c, release);
  const revision = c.s.pauseRevision
    ? revert(c, c.s.pauseRevision, release.revision)
    : (release.revision ?? commit(c, release));

  applyTo(
    c.argo,
    documents(text("deploy/argocd/application.yaml").replace("TARGET_NAMESPACE", c.s.namespace)),
  );

  return accept(c, release, revision);
}

export async function updateGit(c, next) {
  assert(c.s.mode === "gitops" && !c.s.paused && c.s.release);
  const previous = c.s.release;

  await verifiedBackup(c);
  const revision = commit(c, next);

  assert.notEqual(revision, previous.revision, "Нет изменения конфигурации");

  try {
    return await accept(c, next, revision, previous);
  } catch (err) {
    await accept(c, previous, revert(c, revision, previous.revision));
    throw err;
  }
}

export async function revertGit(c) {
  assert(c.s.mode === "gitops" && c.s.previous && !c.s.paused);
  const current = c.s.release;

  await verifiedBackup(c);
  const revision = revert(c, current.revision, c.s.previous.revision);

  return accept(c, c.s.previous, revision, current);
}

export async function pauseGit(c) {
  assert.equal(c.s.mode, "gitops");
  if (c.s.paused) return;

  const started = performance.now();

  if (c.s.release) {
    c.s.pauseRevision ??= commitPause(c, c.s.release.revision);
    c.persist();
    await sync(c, c.s.pauseRevision, { paused: true });
    edge(c, c.s.release, true);
  }

  if (c.s.provisioned) data(c, true, started);
  c.s.paused = true;
  c.persist();
}
