import assert from "node:assert/strict";
import {
  existsSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as sessions from "../scripts/headlamp-session.mjs";
import { parseArgs } from "../scripts/cluster.mjs";
import { budget } from "../scripts/render.mjs";
import { lock } from "../scripts/local.mjs";
import {
  applicationPods,
  headlampJob,
  operatorAccess,
  serverAccess,
  validateSession,
} from "../scripts/headlamp.mjs";

const namespace = "tf-" + "a".repeat(16);
const state = {
  namespace,
  id: namespace.slice(3),
  mode: "helm",
  profile: "core",
  port: 8080,
  nodeAddress: "172.20.0.2",
  release: { tag: namespace + "-123456abcdef" },
};

function resource(kind, name, parent, role = "web") {
  const ownerReferences = parent
    ? [
        {
          kind: parent.kind,
          name: parent.metadata.name,
          uid: parent.metadata.uid,
          controller: true,
        },
      ]
    : [];

  return {
    kind,
    apiVersion: kind === "Pod" ? "v1" : "apps/v1",
    metadata: {
      name,
      uid: `id-${name}`,
      namespace,
      ownerReferences,
      labels: { "tradeflow.local/tier": "application", app: role },
    },
    spec: {
      serviceAccountName: "tf-application",
      containers: [{ name: role, image: `tradeflow-${role}:${state.release.tag}` }],
    },
  };
}

test("KUBE-11: только Pod текущего выпуска с подтверждёнными владельцами", () => {
  const deployment = resource("Deployment", "web");
  const rs = resource("ReplicaSet", "web-123", deployment);
  const web = resource("Pod", "web-123-first", rs);
  const foreign = [
    resource("Pod", "web-other", resource("Job", "other")),
    resource("Pod", "db-0", rs, "postgres"),
    resource("Pod", "fake", rs),
    resource("Pod", "old", rs),
    resource("Pod", "different", rs),
    resource("Pod", "sidecar", rs),
    resource("Pod", "wrong-sa", rs),
    resource("Pod", "unlabelled", rs),
  ];

  foreign[2].metadata.ownerReferences[0].uid = "old-rs";
  foreign[3].spec.containers[0].image = "tradeflow-web:old";
  foreign[4].metadata.namespace = "kube-system";
  foreign[5].spec.containers.push({ name: "foreign" });
  foreign[6].spec.serviceAccountName = "default";
  delete foreign[7].metadata.labels["tradeflow.local/tier"];
  const pods = [web, ...foreign];

  assert.deepEqual(applicationPods(state, [deployment], [rs], pods), [web.metadata.name]);
  rs.metadata.ownerReferences[0].uid = "old-deployment";
  assert.deepEqual(applicationPods(state, [deployment], [rs], pods), []);
});

function staleSession(t) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1) });
  const dir = mkdtempSync(join(tmpdir(), "tf-headlamp-"));

  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let live = true;
  const c = {
    dir,
    s: { ...state, uid: "namespace-A", hash: "config-A" },
    guard() {},
    kube(args) {
      assert.equal(args[0], "get");

      return live ? "exists" : "";
    },
  };

  const issue = (n) => {
    const name = `tf-headlamp-${String(n).padStart(12, "0")}`;

    return sessions.recordToken(c, name, name + "-abcde-operator", {
      expirationTimestamp: new Date(Date.now() + 1800000).toISOString(),
      token: "fixture-" + n,
    });
  };

  const first = issue(1);
  const symlink = issue(2);
  const hardlink = issue(3);
  const changed = issue(4);
  const stranger = join(dir, "tf-headlamp-999999999999.token");

  writeFileSync(stranger, "foreign", { mode: 0o600 });
  rmSync(symlink);
  symlinkSync(stranger, symlink);
  linkSync(hardlink, join(dir, "alias"));
  writeFileSync(changed, "different");
  t.mock.timers.tick(1800000);
  const active = issue(5);

  sessions.cleanExpired(c);
  assert(existsSync(first));
  live = false;
  sessions.cleanExpired({ ...c, s: { ...c.s, uid: "another-namespace" } });
  sessions.cleanExpired({ ...c, s: { ...c.s, hash: "another-config" } });
  assert(existsSync(first));
  sessions.cleanExpired(c);
  sessions.cleanExpired(c);
  assert(!existsSync(first));
  for (const file of [symlink, hardlink, changed, active, stranger]) assert(existsSync(file));
  assert.equal(readFileSync(stranger, "utf8"), "foreign");
  console.log("TF-CHECK deploy/tests/headlamp.test.mjs#staleSession");
}

test("KUBE-11: после аварии удаляется только подтверждённый истёкший файл стенда", staleSession);

function operatorPolicy() {
  const name = "tf-headlamp-abcdef";
  const job = headlampJob(state, name, 4466);

  job.metadata.uid = "job-uid";
  const server = resource("Pod", name + "-runner", job);
  const pod = job.spec.template.spec;

  assert.equal(job.spec.activeDeadlineSeconds, 1800);
  assert.equal(job.spec.ttlSecondsAfterFinished, 0);
  assert.equal(pod.restartPolicy, "Never");
  assert.equal(pod.serviceAccountName, name);
  const [container] = pod.containers;

  assert.match(
    lock.images.headlamp,
    /^ghcr\.io\/headlamp-k8s\/headlamp:v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/,
  );
  assert.equal(container.image, lock.images.headlamp.split("@")[0]);
  assert.equal(container.imagePullPolicy, "Never");
  assert(container.args.includes("-listen-addr=127.0.0.1"));
  assert(!container.args.some((arg) => arg.includes("unsafe")));
  assert.equal(container.securityContext.readOnlyRootFilesystem, true);
  const [account, network] = serverAccess(state, job);

  assert.equal(account.metadata.name, name);
  assert.equal(network.kind, "NetworkPolicy");
  assert.equal(network.metadata.ownerReferences[0].uid, job.metadata.uid);
  assert.deepEqual(network.spec.egress, [
    { to: [{ ipBlock: { cidr: "172.20.0.2/32" } }], ports: [{ protocol: "TCP", port: 6443 }] },
  ]);
  const names = ["web-123-first", "api-456-pod"];

  assert.throws(() => operatorAccess(server, []));
  const access = operatorAccess(server, names);

  assert.deepEqual(
    access.map((a) => a.kind),
    ["ServiceAccount", "Role", "RoleBinding"],
  );
  const [operator, role, binding] = access;

  assert.notEqual(operator.metadata.name, pod.serviceAccountName);
  assert.equal(operator.automountServiceAccountToken, false);
  assert.deepEqual(binding.subjects, [
    { kind: "ServiceAccount", name: operator.metadata.name, namespace },
  ]);
  assert.deepEqual(binding.roleRef, {
    apiGroup: "rbac.authorization.k8s.io",
    kind: "Role",
    name: role.metadata.name,
  });

  for (const o of access) {
    assert.equal(o.metadata.namespace, namespace);
    assert.equal(o.metadata.ownerReferences[0].uid, server.metadata.uid);
  }

  const allowed = new Set([
    "pods",
    "events",
    "services",
    "persistentvolumeclaims",
    "deployments",
    "replicasets",
    "statefulsets",
    "jobs",
    "horizontalpodautoscalers",
  ]);

  for (const rule of role.rules) {
    if (rule.resourceNames) continue;
    assert(rule.resources.every((r) => allowed.has(r)));
    assert.deepEqual(rule.verbs, ["get", "list", "watch"]);
  }

  assert(
    role.rules.some((r) => r.apiGroups.includes("metrics.k8s.io") && r.resources.includes("pods")),
  );
  assert.deepEqual(
    role.rules.filter((r) => r.resourceNames),
    [
      { apiGroups: [""], resources: ["pods/log"], verbs: ["get"], resourceNames: names },
      { apiGroups: [""], resources: ["pods"], verbs: ["delete"], resourceNames: names },
    ],
  );
  console.log("TF-CHECK deploy/tests/headlamp.test.mjs#operatorPolicy");
}

test("KUBE-11: два аккаунта, закрытый порт, точечные логи и перезапуск", operatorPolicy);

test("KUBE-11: отдельный бюджет и отказ до установки панели", () => {
  const opts = parseArgs(["headlamp", "--port", "4242"]);

  assert.equal(opts.port, 4242);
  assert.equal(parseArgs(["headlamp"]).port, 4466);
  for (const args of [
    ["--port", "80"],
    ["--port", "65536"],
    ["--address", "0.0.0.0"],
    ["--profile", "core"],
    ["--disposable"],
  ])
    assert.throws(() => parseArgs(["headlamp", ...args]));
  assert.throws(() => parseArgs(["up", "--headlamp"]));
  const plain = budget({});
  const extra = budget(parseArgs(["budget", "--headlamp"]));
  for (const field of ["cpuMilli", "memoryMiB", "diskMiB"])
    assert(extra.required[field] > plain.required[field]);
  validateSession(state, 4466);
  validateSession({ ...state, mode: "gitops" }, 4466);
  for (const change of [
    { paused: true },
    { release: null },
    { port: 4466 },
    { transition: {} },
    { pendingGit: {} },
    { release: { tag: "other" } },
  ])
    assert.throws(() => validateSession({ ...state, ...change }, 4466));
});
