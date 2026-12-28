import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer as httpServer } from "node:http";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { join } from "node:path";
import test from "node:test";
import * as sessions from "../scripts/headlamp-session.mjs";
import { panelPort, parseArgs } from "../scripts/cluster.mjs";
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
  assert.deepEqual(pod.volumes, [{ name: "tmp", emptyDir: { sizeLimit: "128Mi" } }]);
  assert.deepEqual(container.volumeMounts, [{ name: "tmp", mountPath: "/tmp" }]);
  assert.equal(container.resources.requests["ephemeral-storage"], "128Mi");
  assert.equal(container.resources.limits["ephemeral-storage"], "160Mi");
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

function automaticBudget() {
  const auto = budget(parseArgs(["budget", "--profile", "full", "--devtools"]));
  const explicit = budget(parseArgs(["budget", "--profile", "full", "--devtools", "--headlamp"]));

  assert.deepEqual(auto, explicit, "В бюджете DevTools должен быть ровно один Headlamp");
  assert.equal(auto.required.diskMiB - budget({ profile: "full" }).required.diskMiB, 512 + 160);
  console.log("TF-CHECK deploy/tests/headlamp.test.mjs#automaticBudget");
}

test("KUBE-11: бюджет DevTools включает ровно один Headlamp", automaticBudget);

function automaticPort() {
  const options = parseArgs(["up", "--devtools", "--headlamp-port", "17486"]);

  assert.equal(options.headlampPort, 17486);
  assert.equal(options.port, undefined);
  assert.equal(panelPort(state), 4466);
  assert.equal(panelPort({ ...state, headlampPort: 17486 }), 17486);
  assert.equal(parseArgs(["headlamp", "--stop"]).stop, true);
  for (const args of [
    ["up", "--headlamp-port", "4411"],
    ["headlamp", "--stop", "--port", "4411"],
    ["deploy", "--devtools", "--headlamp-port", "4411"],
    ["up", "--port", "4466", "--devtools"],
    ["up", "--devtools", "--port", "17486", "--headlamp-port", "17486"],
    ...["0", "80", "65536", "bad"].map((port) => ["up", "--devtools", "--headlamp-port", port]),
  ])
    assert.throws(() => parseArgs(args));
  console.log("TF-CHECK deploy/tests/headlamp.test.mjs#automaticPort");
}

test("KUBE-11: порт автозапуска задаётся при создании локального стенда", automaticPort);

async function automaticOwner(t) {
  const { automatic, checkPort, control, socketPath } =
    await import("../scripts/headlamp-auto.mjs");
  const dir = mkdtempSync(join(tmpdir(), "tf-auto-"));
  const release = { ...state.release, devtools: true, revision: 7 };
  const c = { dir, s: { ...state, uid: "namespace-A", hash: "config-A", release } };

  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert(automatic(c.s));
  for (const change of [
    { paused: true },
    { transition: {} },
    { mode: "gitops" },
    { staging: true },
    { release: state.release },
    { release: null },
  ])
    assert(!automatic({ ...c.s, ...change }));
  assert.equal(await control(c, "status"), null);
  const foreign = join(dir, "foreign");
  const file = socketPath(c);

  writeFileSync(foreign, "untouched");
  symlinkSync(foreign, file);
  await assert.rejects(control(c, "stop"), /канал/i);
  assert.equal(readFileSync(file, "utf8"), "untouched");
  rmSync(file);
  const server = createServer().listen(0, "127.0.0.1");

  await once(server, "listening");
  const port = server.address().port;

  try {
    await assert.rejects(checkPort(port), /порт/i);
    assert(server.listening);
  } finally {
    await new Promise((done) => server.close(done));
  }

  await checkPort(port);
  console.log("TF-CHECK deploy/tests/headlamp.test.mjs#automaticOwner");
}

test("KUBE-11: автозапуск не захватывает чужой порт или канал", automaticOwner);

async function panelEviction() {
  const { lastPanelEviction } = await import("../scripts/report.mjs");
  const event = (pod, at, message) => ({
    reason: "Evicted",
    lastTimestamp: `2026-12-28T10:${at}:00Z`,
    involvedObject: { kind: "Pod", name: pod, namespace },
    message,
  });
  const pod = "tf-headlamp-abcdef123456-abcde";
  const items = [event("web-12345", "57", "unrelated")];
  const c = { s: state, get: () => ({ items }) };

  assert.equal(lastPanelEviction(c), undefined);
  items.push(event(pod, "52", 'Usage of EmptyDir volume "tmp" exceeds the limit "32Mi". private'));
  items.push(event(pod, "51", "The node was low on resource: memory. private"));
  assert.deepEqual(lastPanelEviction(c), { at: "2026-12-28T10:52:00.000Z", cause: "emptyDir" });
  items.push(event(pod, "53", "private"));
  assert.deepEqual(lastPanelEviction(c), { at: "2026-12-28T10:53:00.000Z", cause: "unknown" });
  console.log("TF-CHECK deploy/tests/headlamp.test.mjs#panelEviction");
}

test("KUBE-11: статус сообщает только категорию вытеснения Pod панели", panelEviction);

async function panelRecovery(t) {
  const { panelStatus, socketPath, restartWindow } = await import("../scripts/headlamp-auto.mjs");
  const retry = restartWindow();

  assert(retry(0));
  assert(retry(5000));
  assert(!retry(299999));
  assert(retry(300000));
  assert(!retry(304999));
  assert(retry(305000));

  const dir = mkdtempSync(join(tmpdir(), "tf-panel-"));
  const http = httpServer((_, response) => {
    response.writeHead(code, { "content-type": "text/html" }).end();
  });
  let code = 200;

  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const c = {
    dir,
    s: {
      ...state,
      uid: "ns",
      hash: "test",
      headlampPort: http.address().port,
      release: { ...state.release, devtools: true },
    },
  };
  const name = "tf-headlamp-123456abcdef";
  const pod = `${name}-abcde`;
  const path = socketPath(c);
  const channel = createServer((socket) => socket.once("data", () => socket.end(name)));

  t.after(() => {
    http.close();
    channel.close();
    rmSync(dir, { recursive: true, force: true });
  });
  channel.listen(path);
  await once(channel, "listening");
  chmodSync(path, 0o600);
  sessions.recordToken(c, name, `${pod}-operator`, {
    expirationTimestamp: new Date(Date.now() + 60000).toISOString(),
    token: "test",
  });
  const expected = { pod, phase: "Running", containers: [{ ready: true }] };

  assert.equal((await panelStatus(c, [])).state, "unavailable");
  assert.equal((await panelStatus(c, [{ ...expected, pod: "other" }])).state, "unavailable");
  assert.equal((await panelStatus(c, [{ ...expected, containers: [] }])).state, "unavailable");
  assert.equal((await panelStatus(c, [expected])).state, "ready");
  code = 503;
  assert.equal((await panelStatus(c, [expected])).state, "unavailable");
  console.log("TF-CHECK deploy/tests/headlamp.test.mjs#panelRecovery");
}

test("KUBE-11: готовность требует Pod и HTTP, число перезапусков ограничено", panelRecovery);
