import test from "node:test";
import assert from "node:assert/strict";
import { documents, render } from "../scripts/render.mjs";
import { text } from "../scripts/local.mjs";
import { releaseFiles, revert } from "../scripts/deploy-repository.mjs";
import { continueGit, pauseGit, sync } from "../scripts/gitops.mjs";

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
    name: "tf-cdef1234cdef1234",
    mode: "gitops",
    profile: "core",
    port: 19001,
    nodeAddress: "127.0.0.1",
    key: "must-not-appear",
  };
  const release = { tag: s.name + "-012345abcdef", rollout: "initial" };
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
