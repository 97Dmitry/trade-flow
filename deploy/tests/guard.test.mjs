import test from "node:test";
import assert from "node:assert/strict";
import { validateConfig, verifyIdentity, label, parseArgs } from "../scripts/cluster.mjs";
import { candidate, checkImages, data } from "../scripts/release.mjs";
import { version } from "../../scripts/lib/docs-version.mjs";

const id = "aabbccdd00112233";
const name = `tf-${id}`;
const context = `kind-${name}`;

test("Хранилища остаются доступны, пока приложения работают или завершают запись", () => {
  let replicas = 1;
  const calls = [];
  const c = {
    s: { profile: "core", mode: "helm" },
    get(kind, ...selector) {
      assert.deepEqual(selector, ["-l", "tradeflow.local/tier=application"]);
      if (kind === "deployments") return { items: [{ spec: { replicas } }] };
      assert.equal(kind, "pods");

      return { items: [{ metadata: { name: "worker-pod", deletionTimestamp: new Date() } }] };
    },
    kube(args) {
      calls.push(args);
    },
    helm() {
      calls.push("helm");
      throw Error("Началось выключение хранилищ");
    },
  };

  assert.throws(() => data(c, true), /рабочие реплики/);
  assert.deepEqual(calls, []);
  replicas = 0;
  assert.throws(() => data(c, true), /заверш.*Pod/);
  assert.deepEqual(calls, [
    ["wait", "--for=delete", "pods", "-l", "tradeflow.local/tier=application", "--timeout=55s"],
  ]);
});

test("После исправления исходников не используем кандидата с прошлого выпуска", () => {
  const release = { tag: `${name}-1234567890ab`, source: version() };
  const c = {
    s: { candidate: release },
    guard() {
      throw Error("Требуется пересборка");
    },
  };

  assert.equal(candidate(c), release);
  c.s.candidate = { ...release, source: "sha256:" + "0".repeat(64) };
  assert.throws(() => candidate(c), /Требуется пересборка/);
});

test("Совпадения тега недостаточно для проверки состава выпуска", () => {
  const tag = `${name}-1234567890ab`;
  const app = (role, image = role) => ({
    metadata: { name: role },
    spec: {
      template: { spec: { containers: [{ name: role, image: `tradeflow-${image}:${tag}` }] } },
    },
  });
  const items = [app("api"), app("web"), app("worker")];
  const c = { s: { profile: "core" }, get: () => ({ items }), kube: () => {} };

  checkImages(c, { tag });
  items[1] = app("web", "cli");
  assert.throws(() => checkImages(c, { tag }));
  items[1] = app("web");
  c.s.profile = "full";
  assert.throws(() => checkImages(c, { tag }));
});
const state = { id, name, context, namespace: name, uid: "uuid", nodeId: "d".repeat(64) };
const valid = {
  apiVersion: "v1",
  kind: "Config",
  "current-context": context,
  contexts: [{ name: context, context: { cluster: context, user: context } }],
  clusters: [
    {
      name: context,
      cluster: { server: "https://127.0.0.1:23456", "certificate-authority-data": "YQ==" },
    },
  ],
  users: [
    { name: context, user: { "client-key-data": "YQ==", "client-certificate-data": "YQ==" } },
  ],
};

test("Отказ при внешнем адресе, исполняемом плагине, другом контексте или втором пользователе", () => {
  validateConfig(valid, state);

  for (const change of [
    (c) => (c["current-context"] = "prod"),
    (c) => c.users.push(c.users[0]),
    (c) => (c.clusters[0].cluster.server = "https://remote.example:443"),
    (c) => (c.clusters[0].cluster["proxy-url"] = "http://remote.example"),
    (c) => (c.clusters[0].cluster["insecure-skip-tls-verify"] = true),
    (c) => (c.users[0].user.exec = { command: "example" }),
    (c) => (c.contexts[0].context.namespace = "kube-system"),
  ]) {
    const c = structuredClone(valid);

    change(c);
    assert.throws(() => validateConfig(c, state));
  }
});
test("Замена узла, UID и метки namespace блокирует операции", () => {
  const node = {
    Id: state.nodeId,
    Config: { Labels: { "io.x-k8s.kind.cluster": name, "io.x-k8s.kind.role": "control-plane" } },
  };
  const ns = { metadata: { name, uid: "uuid", labels: { "tradeflow.local/id": id } } };

  verifyIdentity(state, node, ns);
  assert.throws(() => verifyIdentity(state, { ...node, Id: "f".repeat(64) }, ns));
  assert.throws(() => verifyIdentity(state, node, { metadata: { ...ns.metadata, uid: "new" } }));
  assert.throws(() => verifyIdentity(state, node, { metadata: { ...ns.metadata, labels: {} } }));
  assert.throws(() => verifyIdentity({ ...state, namespace: "default" }, node, ns));
  for (const invalid of ["../env", "-default", "foo/bar", "", "kube-system"])
    assert.throws(() => label(invalid));
});
test("Ошибочный профиль, чужой kubeconfig и неявное удаление не допускаются", () => {
  for (const args of [
    ["up", "--profile", "bad"],
    ["down", "--force"],
    ["down", "--kubeconfig", "test"],
    ["up", "--profile"],
    ["deploy", "--disposable"],
    ["budget", "--gitops", "--profile", "search"],
    ["gitops", "--observability"],
    ["gitops", "--staging"],
    ["up", "--gitops"],
  ])
    assert.throws(() => parseArgs(args));
  assert.equal(parseArgs(["down"]).disposable, false);
  assert.equal(parseArgs(["budget", "--gitops"]).mode, "gitops");
});
