import test from "node:test";
import assert from "node:assert/strict";
import { documents, render } from "../scripts/render.mjs";
import { text } from "../scripts/local.mjs";
import { releaseFiles, revert } from "../scripts/deploy-repository.mjs";
import { continueGit, pauseGit, sync } from "../scripts/gitops.mjs";
import * as ops from "../scripts/gitops.mjs";

test("KUBE-09: возврат к принятому выпуску разрешён только при доказанном отказе своей B", async () => {
  const parent = "a".repeat(40),
    revision = "b".repeat(40),
    tree = "c".repeat(40);
  const id = "d".repeat(24),
    syncId = "e".repeat(24);
  const tag = "tf-0123456789abcdef-123456abcdef";
  const backup = { id: "123456abcdef", digest: "f".repeat(64), tag, schema: ["001.sql"] };
  const pendingGit = {
    id,
    action: "release",
    phase: "syncing",
    uid: "owner",
    syncId,
    revision,
    parent,
    tree,
    target: { tag, rollout: "new" },
    backup,
  };
  const s = {
    mode: "gitops",
    namespace: "test",
    profile: "core",
    release: { revision: parent, tag },
    pendingGit,
  };
  const app = documents(
    text("deploy/argocd/application.yaml").replace("TARGET_NAMESPACE", "test"),
  )[0];

  Object.assign(app.metadata, { uid: "owner", resourceVersion: "10" });
  app.status = {
    sync: { revision, status: "OutOfSync" },
    operationState: {
      phase: "Failed",
      finishedAt: "2026-01-01T00:10:00Z",
      operation: { info: [{ name: "operationId", value: syncId }], sync: { revision } },
      syncResult: {
        revision,
        resources: [{ name: "schema-migrate", hookType: "PreSync", hookPhase: "Failed" }],
      },
    },
  };
  const initial = { s, app, git: `${revision} ${tree} ${parent} TradeFlow release ${id}` };
  const fixture = ({ s, app, git }) => ({
    s,
    guard() {},
    argo([command], options) {
      if (command === "get") return JSON.stringify(app);
      assert.equal(command, "exec");
      assert.match(options.input, /git show -s/);

      return git;
    },
    persist() {
      assert.fail("Запись без доказательства");
    },
  });

  assert.equal(ops.recoveryStatus(fixture(initial)).stage, "PreSync");

  for (const [stage, resource] of [
    ["rollout", { name: "worker", status: "SyncFailed" }],
    ["PostSync", { name: "check-ready", hookType: "PostSync", hookPhase: "Failed" }],
  ]) {
    const sample = structuredClone(initial);
    const resources = sample.app.status.operationState.syncResult.resources;

    resources[0].hookPhase = "Succeeded";
    resources.push(resource);
    assert.equal(ops.recoveryStatus(fixture(sample)).stage, stage);
  }

  for (const mutate of [
    (x) => (x.git = x.git.replace(revision, "9".repeat(40))),
    (x) => (x.app.metadata.uid = "other"),
    (x) => (x.app.spec.destination.namespace = "other"),
    (x) => (x.app.status.operationState.operation.info[0].value = "other"),
    (x) => (x.app.operation = { sync: { revision } }),
    (x) => delete x.app.status.operationState.syncResult,
    (x) => (x.app.status.operationState.phase = "Error"),
    (x) => (x.app.status.operationState.phase = "Running"),
    (x) => (x.app.status.operationState.syncResult.resources[0].hookPhase = "Running"),
    (x) => (x.app.status.operationState.syncResult.revision = parent),
    (x) => (x.app.spec.syncPolicy.automated = {}),
    (x) => (x.app.status.operationState.syncResult.resources = []),
    (x) => delete x.app.status.operationState.finishedAt,
    (x) => (x.s.pendingGit.tree = "9".repeat(40)),
    (x) => (x.s.mode = "helm"),
    (x) => (x.s.pendingGit.action = "initial"),
    (x) => (x.s.pendingGit.parent = revision),
    (x) => (x.s.pendingGit.phase = "prepared"),
    (x) => delete x.s.pendingGit.backup,
  ]) {
    const sample = structuredClone(initial);

    mutate(sample);
    const c = fixture(sample);
    const before = structuredClone(c.s);

    const diagnostic = ops.recoveryStatus(c);

    assert.equal(diagnostic.available, false);
    assert(diagnostic.reason);
    await assert.rejects(ops.recoverGit(c));
    assert.deepEqual(c.s, before);
  }

  assert.throws(() => ops.compatibleSchema(backup, ["001.sql"], ["001.sql", "002.sql"]), /схем/);
});

test("KUBE-09: при постороннем HEAD повтор останавливается до публикации статики", async () => {
  const pendingGit = {
    id: "c".repeat(24),
    action: "release",
    parent: "a".repeat(40),
    tree: "b".repeat(40),
    target: { tag: "tf-0123456789abcdef-123456abcdef" },
    phase: "prepared",
  };
  const c = {
    s: { mode: "gitops", pendingGit: structuredClone(pendingGit) },
    guard() {},
    argo([command], { input }) {
      assert.equal(command, "exec");
      assert.match(input, /git show -s/);

      return `${"e".repeat(40)} ${pendingGit.tree} ${pendingGit.parent} external change`;
    },
    kube() {
      assert.fail("Публикация статики при постороннем HEAD");
    },
  };

  await assert.rejects(continueGit(c, "release"), /Посторонний HEAD/);
  assert.deepEqual(c.s.pendingGit, pendingGit);
});

test("KUBE-09: намерение паузы записано до публикации commit", async () => {
  const revision = "a".repeat(40);
  const tree = "b".repeat(40);
  let saved;
  const c = {
    s: { mode: "gitops", release: { revision, tag: "tf-0123456789abcdef-123456abcdef" } },
    guard() {},
    persist() {
      saved = structuredClone(this.s.pendingGit);
    },
    argo(_args, { input }) {
      if (input.includes("git commit ")) {
        assert.equal(saved?.parent, revision);
        assert.equal(saved.tree, tree);
        assert.equal(saved.action, "pause");
        assert.match(saved.id, /^[a-f0-9]{24}$/);
        throw Error("Барьeр публикации");
      }

      if (input.includes("git write-tree")) return tree;

      return `${revision} ${"c".repeat(40)} ${"d".repeat(40)} old`;
    },
  };

  await assert.rejects(pauseGit(c), /Барьeр публикации/);
});

test("KUBE-09: повтор после успешной синхронизации не запускает хуки повторно", async () => {
  const revision = "b".repeat(40);
  const id = "c".repeat(24);
  const a = {
    metadata: { uid: "owner", resourceVersion: "2" },
    spec: {
      project: "tradeflow",
      destination: { server: "https://kubernetes.default.svc", namespace: "test" },
      source: {
        repoURL: "git://deploy-git:9418/tradeflow.git",
        targetRevision: "main",
        path: "deploy/charts/tradeflow",
      },
    },
    status: {
      sync: { revision, status: "Synced" },
      health: { status: "Healthy" },
      operationState: {
        phase: "Succeeded",
        operation: { info: [{ name: "operationId", value: id }], sync: { revision } },
        syncResult: {
          revision,
          resources: [
            { name: "schema-migrate", hookType: "PreSync", hookPhase: "Succeeded" },
            { name: "check-ready", hookType: "PostSync", hookPhase: "Succeeded" },
          ],
        },
      },
    },
  };
  const c = {
    s: { mode: "gitops", namespace: "test" },
    argo([command]) {
      assert.equal(command, "get");

      return JSON.stringify(a);
    },
  };

  assert.equal((await sync(c, revision, { id })).revision, revision);
  a.operation = { sync: { revision: "d".repeat(40) } };
  await assert.rejects(sync(c, revision, { id }), /синхронизац/);
});

test("KUBE-09: возврат требует двух разных проверенных ревизий до обращения к Git", () => {
  let calls = 0;
  const c = {
    s: { mode: "gitops" },
    argo: () => {
      calls++;

      return "e".repeat(40);
    },
  };
  const head = "1".repeat(40);
  for (const target of [undefined, "HEAD~1", head]) assert.throws(() => revert(c, head, target));
  assert.equal(calls, 0);
});

test("KUBE-09: приложение не получает инфраструктуру, миграция и проверка готовности разделены", () => {
  const resources = documents(render("tradeflow", { mode: "gitops" }));
  const hooks = resources.filter((r) => r.kind === "Job");

  assert.deepEqual(hooks.map((r) => r.metadata.annotations["argocd.argoproj.io/hook"]).sort(), [
    "PostSync",
    "PreSync",
  ]);

  for (const hpa of resources.filter((r) => r.kind === "HorizontalPodAutoscaler")) {
    const target = resources.find(
      (r) => r.kind === "Deployment" && r.metadata.name === hpa.spec.scaleTargetRef.name,
    );
    const wave = (r) => Number(r.metadata.annotations?.["argocd.argoproj.io/sync-wave"] ?? 0);

    assert(wave(hpa) > wave(target), `HPA ${hpa.metadata.name} должен дождаться Deployment`);
  }

  for (const r of resources) {
    assert(
      ["Deployment", "Service", "Job", "HorizontalPodAutoscaler", "PodDisruptionBudget"].includes(
        r.kind,
      ),
      r.kind,
    );
    assert(!r.metadata.annotations?.["helm.sh/hook"]);
    assert(!r.metadata.namespace || r.metadata.namespace === "tf-render");
    assert.notEqual(r.metadata.name, "edge");
  }

  const [project] = documents(text("deploy/argocd/project.yaml"));

  assert.equal(project.spec.sourceRepos.length, 1);
  assert.equal(project.spec.destinations.length, 1);
  assert.deepEqual(project.spec.clusterResourceWhitelist, []);
  assert(!JSON.stringify(project.spec).includes("*"));
  assert(
    !project.spec.namespaceResourceWhitelist.some((r) =>
      ["Secret", "PersistentVolumeClaim", "StatefulSet"].includes(r.kind),
    ),
  );
  assert.deepEqual(
    [...new Set(resources.map((r) => r.kind))].sort(),
    project.spec.namespaceResourceWhitelist.map((r) => r.kind).sort(),
  );
});

test("KUBE-09: только материалы выпуска и доступ в пределах окружения", () => {
  const s = {
    name: "tradeflow-demo",
    namespace: "tf-cdef1234cdef1234",
    mode: "gitops",
    profile: "core",
    port: 19001,
    nodeAddress: "127.0.0.1",
    key: "must-not-appear",
  };
  const release = { tag: s.namespace + "-012345abcdef", rollout: "initial" };
  const files = releaseFiles(s, release, false);

  assert.equal(files.size, 10);
  assert([...files.keys()].every((path) => path.startsWith("deploy/") && !path.includes("..")));
  assert(![...files.values()].join("").includes(s.key));
  assert.throws(() => releaseFiles(s, { ...release, tag: "latest" }, false));
  assert.throws(() => releaseFiles({ ...s, mode: "helm" }, release, false));
  const [role, binding] = documents(text("deploy/argocd/bootstrap-local/target.yaml"));

  assert.equal(role.kind, "Role");
  assert.equal(binding.kind, "RoleBinding");

  for (const rule of role.rules) {
    assert(
      !rule.resources.some((resource) =>
        ["*", "secrets", "persistentvolumeclaims", "statefulsets", "pods/exec"].includes(resource),
      ),
    );
  }
});
