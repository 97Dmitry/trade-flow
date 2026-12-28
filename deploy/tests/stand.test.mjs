import assert from "node:assert/strict";
import test from "node:test";
import * as cluster from "../scripts/cluster.mjs";
import { status } from "../scripts/release.mjs";

const id = "0123456789abcdef";
const namespace = "tf-" + id;
const state = {
  key: "tradeflow",
  id,
  namespace,
  uid: "ours",
  edgeUid: "edge",
  nodeId: "5".repeat(64),
  name: "tradeflow",
  context: "kind-tradeflow",
  profile: "core",
  mode: "helm",
  disposable: false,
  paused: true,
  provisioned: true,
  release: { tag: namespace + "-abcdef987654", revision: 1 },
};

function standNames() {
  const previous = process.env.TF_KIND;

  try {
    delete process.env.TF_KIND;
    assert.equal(cluster.label(), "tradeflow");
    assert.equal(cluster.clusterName() + "-control-plane", "tradeflow-control-plane");
    process.env.TF_KIND = "training2";
    assert.equal(cluster.clusterName(), "tradeflow-training2");
    for (const foreign of ["", "TradeFlow", "../x", "-prod", "a".repeat(25)])
      assert.throws(() => cluster.clusterName(foreign));
  } finally {
    if (previous === undefined) delete process.env.TF_KIND;
    else process.env.TF_KIND = previous;
  }

  const ns = {
    metadata: { name: namespace, uid: state.uid, labels: { "tradeflow.local/id": id } },
  };
  const node = {
    Id: state.nodeId,
    Config: {
      Labels: { "io.x-k8s.kind.cluster": "tradeflow", "io.x-k8s.kind.role": "control-plane" },
    },
  };

  cluster.verifyIdentity(state, node, ns);
  for (const override of [
    { key: "other" },
    { key: undefined },
    { nodeId: "6".repeat(64) },
    { namespace: state.name },
    { context: "kind-" + namespace },
    { uid: "recreated" },
  ])
    assert.throws(() => cluster.verifyIdentity({ ...state, ...override }, node, ns));

  node.Config.Labels["io.x-k8s.kind.cluster"] = namespace;
  cluster.verifyIdentity(
    { ...state, key: undefined, name: namespace, context: "kind-" + namespace },
    node,
    ns,
  );
  console.log("TF-CHECK deploy/tests/stand.test.mjs#standNames");
}

test(
  "KUBE-01: читаемое имя kind и отдельная проверка владельца нового и прежнего стенда",
  standNames,
);

function destroyCommand() {
  assert.equal(cluster.parseArgs(["destroy", "--confirm", namespace]).confirm, namespace);
  for (const args of [
    ["destroy"],
    ["destroy", "--confirm", "tradeflow"],
    ["destroy", "--confirm", id],
    ["destroy", "--confirm", namespace, "--confirm", namespace],
    ["destroy", "--disposable", "--confirm", namespace],
    ["down", "--confirm", namespace],
    ["up", "--confirm", namespace],
  ])
    assert.throws(() => cluster.parseArgs(args));
  assert.equal(cluster.parseArgs(["down", "--disposable"]).disposable, true);
  console.log("TF-CHECK deploy/tests/stand.test.mjs#destroyCommand");
}

test("KUBE-01: окончательное удаление требует отдельной команды с ID экземпляра", destroyCommand);

function pausedStand() {
  const claims = ["backups", "web-assets", "data-postgres-0"].map((name, index) => ({
    metadata: { name, namespace, uid: "uid-" + index },
    spec: { volumeName: "pv-" + index },
    status: { phase: "Bound" },
  }));

  return {
    releases: ["tradeflow", "local-data"].map((name) => ({ name, namespace, status: "deployed" })),
    app: { profile: "core", mode: "helm", paused: true, tag: state.release.tag },
    data: { profile: "core", paused: true },
    namespaces: [
      "default",
      "kube-system",
      "kube-public",
      "kube-node-lease",
      "local-path-storage",
      namespace,
      namespace + "-edge",
    ].map((name) => ({ metadata: { name } })),
    pods: [{ metadata: { namespace: "kube-system" }, status: { phase: "Running" } }],
    workloads: [{ metadata: { namespace }, spec: { replicas: 0 } }],
    claims,
    volumes: claims.map((x) => ({
      metadata: { name: x.spec.volumeName },
      spec: { claimRef: { ...x.metadata } },
    })),
  };
}

function destroyGuards() {
  cluster.assertRetired(state, namespace, pausedStand());
  assert.throws(() => cluster.assertRetired(state, "tf-abcdef0123456789", pausedStand()));
  for (const override of [
    { mode: "gitops" },
    { disposable: true },
    { paused: false },
    { transition: {} },
    { pendingGit: {} },
    { candidate: {} },
    { staging: true },
    { edgeUid: null },
    { release: null },
  ])
    assert.throws(() => cluster.assertRetired({ ...state, ...override }, namespace, pausedStand()));

  for (const change of [
    (x) => x.releases.pop(),
    (x) => (x.releases[0].status = "pending-upgrade"),
    (x) => (x.app.tag = "other"),
    (x) => (x.app.paused = false),
    (x) => (x.data.paused = false),
    (x) => x.pods.push({ metadata: { namespace }, status: { phase: "Running" } }),
    (x) =>
      x.pods.push({ metadata: { namespace: namespace + "-edge" }, status: { phase: "Pending" } }),
    (x) => (x.workloads[0].spec.replicas = 1),
    (x) => x.namespaces.push({ metadata: { name: "foreign" } }),
    (x) => (x.claims[0].metadata.namespace = "default"),
    (x) => (x.volumes[0].spec.claimRef.uid = "rebound"),
    (x) => x.volumes.push({ metadata: { name: "external" }, spec: {} }),
    (x) => x.claims.pop(),
  ]) {
    const sample = pausedStand();

    change(sample);
    assert.throws(() => cluster.assertRetired(state, namespace, sample));
  }

  console.log("TF-CHECK deploy/tests/stand.test.mjs#destroyGuards");
}

test(
  "KUBE-01: посторонние тома, запущенные процессы и незаконченный выпуск запрещают удаление",
  destroyGuards,
);

function pending(name) {
  return {
    metadata: {
      name,
      namespace,
      uid: "unused-" + name,
      labels: { "app.kubernetes.io/managed-by": "Helm" },
      annotations: {
        "meta.helm.sh/release-name": "local-data",
        "meta.helm.sh/release-namespace": namespace,
      },
    },
    spec: { storageClassName: "standard" },
    status: { phase: "Pending" },
  };
}

function unusedClaims() {
  const sample = pausedStand();

  sample.claims[0] = pending("backups");
  sample.volumes.shift();
  cluster.assertRetired(state, namespace, sample);
  assert.throws(() => cluster.assertRetired({ ...state, verifiedBackup: {} }, namespace, sample));

  for (const change of [
    (x) => (x.claims[0].metadata.namespace = "default"),
    (x) => (x.claims[0].metadata.deletionTimestamp = "2026-12-28T10:00:00Z"),
    (x) => (x.claims[0].metadata.labels = {}),
    (x) => (x.claims[0].metadata.annotations["meta.helm.sh/release-namespace"] = "default"),
    (x) => (x.claims[0].metadata.annotations["meta.helm.sh/release-name"] = "other"),
    (x) => (x.claims[0].metadata.annotations["volume.kubernetes.io/selected-node"] = "node"),
    (x) => (x.claims[0].metadata.annotations["pv.kubernetes.io/bind-completed"] = ""),
    (x) => (x.claims[0].spec.volumeName = "previous"),
    (x) => (x.claims[0].spec.storageClassName = "external"),
    (x) => (x.claims[0].spec.dataSource = { name: "copy" }),
    (x) => (x.claims[0].status.phase = "Lost"),
    (x) => x.volumes.push(pausedStand().volumes[0]),
    (x) => {
      x.claims[2] = pending("data-postgres-0");
      x.volumes.pop();
    },
  ]) {
    const changed = structuredClone(sample);

    change(changed);
    assert.throws(() => cluster.assertRetired(state, namespace, changed));
  }

  sample.app.profile = sample.data.profile = "events";
  const kafka = {
    metadata: { name: "data-kafka-0", namespace, uid: "kafka" },
    spec: { volumeName: "pv-kafka" },
    status: { phase: "Bound" },
  };

  sample.claims.push(kafka, pending("event-archives"));
  sample.volumes.push({ metadata: { name: "pv-kafka" }, spec: { claimRef: kafka.metadata } });
  cluster.assertRetired({ ...state, profile: "events" }, namespace, sample);
  console.log("TF-CHECK deploy/tests/stand.test.mjs#unusedClaims");
}

test("KUBE-01: до первого использования резервный PVC может ждать потребителя", unusedClaims);

function volumeIdentity() {
  const { claims } = pausedStand();
  const read = () =>
    status({
      s: { ...state, mode: "gitops" },
      get: (resource) => ({ items: resource === "pvc" ? claims : [] }),
    }).volumes[0];

  const initial = read();

  assert.deepEqual(initial, { name: "backups", uid: "uid-0", volumeName: "pv-0", state: "Bound" });
  claims[0].metadata.uid = "new-uid";
  claims[0].spec.volumeName = "other-pv";
  assert.deepEqual(read(), { ...initial, uid: "new-uid", volumeName: "other-pv" });
  claims[0] = pending("backups");
  assert.deepEqual(JSON.parse(JSON.stringify(read())), {
    name: "backups",
    uid: "unused-backups",
    state: "Pending",
  });
  console.log("TF-CHECK deploy/tests/stand.test.mjs#volumeIdentity");
}

test("KUBE-01: статус отличает пересозданные PVC с прежними именами", volumeIdentity);
