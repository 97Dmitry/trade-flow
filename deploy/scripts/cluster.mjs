import assert from "node:assert/strict";
import {
  lstatSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  chmodSync,
} from "node:fs";
import { resolve } from "node:path";
import { parse, stringify } from "yaml";
import { run, save, sha, text, random, docker, checkDocker, lock } from "./local.mjs";
import { assertRetired, inventory } from "./retirement.mjs";

export { assertRetired };

export const profiles = ["core", "events", "analytics", "search", "full"];
export const defaultHeadlampPort = 4466;

export function label(value = process.env.TF_KIND ?? "tradeflow") {
  assert(typeof value === "string" && /^[a-z][a-z0-9]{0,23}$/.test(value), "Недопустимый TF_KIND");

  return value;
}

export function clusterName(key) {
  const name = label(key);

  return name === "tradeflow" ? name : "tradeflow-" + name;
}

function checkMode(options) {
  if (options.devtools)
    assert(options.mode !== "gitops" && !options.staging, "DevTools: только локальный Helm");
  if (options.mode === "gitops")
    assert(
      (options.profile ?? "core") === "core" && !options.observability && !options.staging,
      "GitOps: отдельный локальный профиль core",
    );
}

export function panelPort(s) {
  const port = s.headlampPort ?? defaultHeadlampPort;

  assert(
    Number.isInteger(port) && port >= 1024 && port <= 65535 && port !== (s.port ?? 18091),
    "Для Headlamp нужен отдельный порт от 1024 до 65535",
  );

  return port;
}

export function parseArgs([command, ...args]) {
  assert(
    [
      "up",
      "deploy",
      "budget",
      "status",
      "smoke",
      "rollback",
      "recover-git",
      "down",
      "destroy",
      "gitops",
      "backup",
      "headlamp",
    ].includes(command),
    "Неизвестная команда",
  );
  const result = { command, disposable: false, staging: false, observability: false };
  if (command === "gitops") result.mode = "gitops";
  if (command === "headlamp") result.port = defaultHeadlampPort;

  const seen = new Set();

  while (args.length) {
    const opt = args.shift();

    assert(!seen.has(opt), "Повтор параметра");
    seen.add(opt);
    if (opt === "--disposable" && ["up", "down", "gitops"].includes(command))
      result.disposable = true;
    else if (opt === "--confirm" && command === "destroy") result.confirm = args.shift();
    else if (opt === "--devtools" && ["up", "deploy", "budget"].includes(command))
      result.devtools = true;
    else if (opt === "--headlamp-port" && command === "up")
      result.headlampPort = Number(args.shift());
    else if (opt === "--stop" && command === "headlamp") result.stop = true;
    else if (command === "budget" && opt === "--gitops") result.mode = "gitops";
    else if (command === "budget" && opt === "--headlamp") result.headlamp = true;
    else if (opt === "--port" && ["up", "budget", "gitops", "headlamp"].includes(command)) {
      result.port = Number(args.shift());
      assert(Number.isInteger(result.port) && result.port >= 1024 && result.port <= 65535);
    } else if (["up", "budget", "gitops"].includes(command)) {
      if (opt === "--profile") {
        result.profile = args.shift();
        assert(profiles.includes(result.profile), "Неизвестный профиль");
      } else if (opt === "--staging") result.staging = true;
      else if (opt === "--observability") result.observability = true;
      else throw Error("Недопустимый параметр: " + opt);
    } else throw Error("Недопустимый параметр: " + opt);
  }

  checkMode(result);
  if (command === "destroy")
    assert(
      /^tf-[a-f0-9]{16}$/.test(result.confirm),
      "Нужен --confirm с ID из k8s:status после паузы",
    );

  if (command === "headlamp") {
    result.explicitPort = seen.has("--port");
    assert(!result.stop || !result.explicitPort, "Для остановки Headlamp порт не нужен");
  }

  if (result.headlampPort !== undefined) assert(result.devtools, "Добавьте --devtools");
  if (command === "up" && result.devtools) panelPort(result);

  return result;
}

function identity(s) {
  // У ранее созданных кластеров имя совпадает с уникальным namespace.
  assert(
    /^[a-f0-9]{16}$/.test(s.id) &&
      s.namespace === "tf-" + s.id &&
      s.name === (s.key === undefined ? s.namespace : clusterName(s.key)) &&
      s.context === "kind-" + s.name,
    "Чужой стенд",
  );
}

export function validateConfig(config, s) {
  identity(s);
  assert(
    config.kind === "Config" &&
      config.apiVersion === "v1" &&
      config["current-context"] === s.context,
  );
  for (const k of ["contexts", "clusters", "users"])
    assert(config[k].length === 1 && config[k][0].name === s.context);
  assert.deepEqual(config.contexts[0].context, { cluster: s.context, user: s.context });
  const cluster = config.clusters[0].cluster,
    user = config.users[0].user;

  assert.deepEqual(Object.keys(cluster).sort(), ["certificate-authority-data", "server"]);
  assert.deepEqual(Object.keys(user).sort(), ["client-certificate-data", "client-key-data"]);
  assert(/^https:\/\/127\.0\.0\.1:\d{4,5}$/.test(cluster.server));
  assert(
    user["client-certificate-data"] &&
      user["client-key-data"] &&
      cluster["certificate-authority-data"],
  );
}

export function verifyIdentity(s, node, ns) {
  identity(s);
  const labels = node.Config.Labels;

  assert(
    /^[a-f0-9]{64}$/.test(s.nodeId) &&
      node.Id === s.nodeId &&
      labels["io.x-k8s.kind.cluster"] === s.name &&
      labels["io.x-k8s.kind.role"] === "control-plane",
    "Подменён узел kind",
  );
  assert(
    ns.metadata.name === s.namespace &&
      ns.metadata.labels["tradeflow.local/id"] === s.id &&
      s.uid &&
      ns.metadata.uid === s.uid,
    "Подменён namespace",
  );
}

function paths(key) {
  const selected = label(key);
  const dir = resolve(".env.tf-kind-" + selected);

  return { key: selected, dir, config: resolve(dir, "config"), state: resolve(dir, "state.json") };
}

const nodeInfo = (s) =>
  JSON.parse(
    docker(
      "inspect",
      "--type",
      "container",
      "--format",
      '{"Id":"{{.Id}}","Config":{"Labels":{{json .Config.Labels}}}}',
      s.name + "-control-plane",
    ),
  );

function privatePath(path, isDir = false) {
  const info = lstatSync(path);

  assert(
    info.uid === process.getuid() &&
      (info.mode & 0o077) === 0 &&
      (isDir ? info.isDirectory() : info.isFile()),
    "Небезопасные права стенда",
  );
}

function client(p, s) {
  const env = {
    KUBECONFIG: p.config,
    HELM_CONFIG_HOME: resolve(p.dir, "helm"),
    HELM_CACHE_HOME: resolve(p.dir, "cache"),
    HELM_DATA_HOME: resolve(p.dir, "data"),
  };

  function kubectl(args, options = {}, namespace = s.namespace) {
    return run(
      "kubectl",
      ["--kubeconfig", p.config, "--context", s.context, "--namespace", namespace, ...args],
      { ...options, env },
    );
  }

  function guard() {
    if (s.key !== undefined) assert.equal(s.key, p.key, "Другой каталог стенда");
    privatePath(p.dir, true);
    privatePath(p.config);
    privatePath(p.state);
    const cfg = readFileSync(p.config);

    assert(sha(cfg) === s.hash, "Изменён kubeconfig");
    validateConfig(parse(cfg.toString()), s);
    const node = nodeInfo(s);

    assert(node.Id === s.nodeId, "Другой контейнер kind");
    const ns = JSON.parse(
      kubectl(["get", "namespace", s.namespace, "-o", "json", "--request-timeout=10s"]),
    );

    verifyIdentity(s, node, ns);

    for (const suffix of ["edge", "gitops"]) {
      const uid = s[suffix + "Uid"];
      if (!uid) continue;

      const { metadata } = JSON.parse(
        kubectl([
          "get",
          "namespace",
          s.namespace + "-" + suffix,
          "-o",
          "json",
          "--request-timeout=10s",
        ]),
      );

      assert(
        metadata.uid === uid && metadata.labels["tradeflow.local/id"] === s.id,
        "Подменён namespace " + suffix,
      );
    }
  }

  function kube(args, options) {
    if (
      ![
        "get",
        "logs",
        "wait",
        "top",
        "describe",
        "rollout-status",
        "api-resources",
        "version",
      ].includes(args[0])
    )
      guard();

    return kubectl(args, options);
  }

  const apply = (manifest, options = {}) =>
    kube(["apply", "--server-side", "--field-manager=tradeflow-bootstrap", "-f", "-"], {
      ...options,
      input: typeof manifest === "string" ? manifest : JSON.stringify(manifest),
    });

  function helm(args, options) {
    guard();

    return run(
      "helm",
      [...args, "--kubeconfig", p.config, "--kube-context", s.context, "--namespace", s.namespace],
      { ...options, env },
    );
  }

  function kind(args, options) {
    guard();

    return run("kind", [...args, "--name", s.name], { ...options, env });
  }

  function system(args, options = {}) {
    guard();
    assert(["apply", "get", "wait", "rollout"].includes(args[0]));

    return run(
      "kubectl",
      ["--kubeconfig", p.config, "--context", s.context, "--namespace", "kube-system", ...args],
      { ...options, env },
    );
  }

  function persist() {
    guard();
    save(p.state, s);
  }

  function auxiliary(suffix) {
    if (suffix === "gitops") assert.equal(s.mode, "gitops");
    guard();
    if (s[suffix + "Uid"]) return;

    const name = s.namespace + "-" + suffix;
    const created = JSON.parse(
      kube(["create", "-f", "-", "-o", "json"], {
        input: JSON.stringify({
          apiVersion: "v1",
          kind: "Namespace",
          metadata: { name, labels: { "tradeflow.local/id": s.id } },
        }),
      }),
    );

    s[suffix + "Uid"] = created.metadata.uid;
    persist();
  }

  function scoped(suffix, args, options) {
    assert(s[suffix + "Uid"] && s.mode === "gitops");
    if (!["get", "wait", "logs"].includes(args[0])) guard();

    return kubectl(args, options, s.namespace + "-" + suffix);
  }

  function removeCluster() {
    guard();
    const nodes = docker(
      "ps",
      "-aq",
      "--no-trunc",
      "--filter",
      "label=io.x-k8s.kind.cluster=" + s.name,
    ).split("\n");

    assert.deepEqual(nodes, [s.nodeId], "Состав узлов изменён");
    kind(["delete", "cluster", "--kubeconfig", p.config]);
    assert(!docker("ps", "-aq", "--filter", "id=" + s.nodeId), "Контейнер kind остался на месте");
    rmSync(p.dir, { recursive: true });
  }

  function destroy() {
    assert(s.disposable === true, "Стенд не помечен одноразовым");
    removeCluster();
  }

  function retire(confirm) {
    assert(process.env.TF_KIND === p.key, "Для удаления явно укажите TF_KIND");
    guard();
    assert(confirm === s.namespace, "Неверный ID экземпляра");
    assertRetired(s, confirm, inventory(get, helm));
    assert(
      !readdirSync(p.dir).some((entry) => /\.(token|session|sock)$/.test(entry)),
      "Сначала закройте сеанс Headlamp",
    );
    removeCluster();
  }

  const get = (...args) => JSON.parse(kube(["get", ...args, "-o", "json"]));

  return {
    s,
    dir: p.dir,
    config: p.config,
    kube,
    get,
    helm,
    apply,
    guard,
    persist,
    kind,
    system,
    destroy,
    retire,
    edgeNamespace: () => auxiliary("edge"),
    argoNamespace: () => auxiliary("gitops"),
    edge: (args, options) => scoped("edge", args, options),
    argo: (args, options) => scoped("gitops", args, options),
  };
}

export function open(key) {
  checkDocker();
  const p = paths(key);

  privatePath(p.dir, true);
  privatePath(p.state);
  const s = JSON.parse(text(p.state));

  assert(profiles.includes(s.profile) && ["helm", "gitops"].includes(s.mode));
  const c = client(p, s);

  c.guard();

  return c;
}

export function create(options = {}, key) {
  checkMode(options);
  const p = paths(key);

  if (existsSync(p.dir)) {
    const c = open(key);
    if (options.headlampPort !== undefined)
      assert.equal(panelPort(c.s), options.headlampPort, "Другой порт Headlamp");
    for (const k of ["mode", "profile", "port"])
      if (options[k] !== undefined) assert.equal(c.s[k], options[k], `Другой ${k}`);
    for (const k of ["disposable", "observability", "staging"])
      if (options[k]) assert(c.s[k], `Отличается ${k}`);

    return c;
  }

  const capacity = checkDocker();
  const id = random(8),
    name = clusterName(p.key);
  const s = {
    id,
    key: p.key,
    name,
    namespace: "tf-" + id,
    context: "kind-" + name,
    profile: options.profile ?? "core",
    mode: options.mode ?? "helm",
    port: options.port ?? 18091,
    headlampPort: options.headlampPort ?? defaultHeadlampPort,
    disposable: !!options.disposable,
    staging: !!options.staging,
    observability: !!options.observability,
  };

  assert(profiles.includes(s.profile) && ["helm", "gitops"].includes(s.mode));
  assert(Number.isInteger(s.port) && s.port >= 1024 && s.port <= 65535);
  if (options.devtools || options.headlampPort !== undefined) panelPort(s);
  assert(capacity.cpu >= 2 && capacity.memoryMiB >= 4096, "Недостаточно ресурсов для kind");
  assert(!docker("ps", "-aq", "--filter", "label=io.x-k8s.kind.cluster=" + name), "Имя занято");
  assert(
    !docker("ps", "-aq", "--filter", `name=^/${name}-control-plane$`),
    "Имя контейнера занято",
  );
  const spec = parse(text("deploy/kind/cluster.yaml"));

  spec.nodes[0].extraPortMappings[0].hostPort = s.port;
  mkdirSync(p.dir, { mode: 0o700 });
  console.log(`Создание ${name} (${s.profile}, ${s.mode}), 127.0.0.1:${s.port}`);
  run(
    "kind",
    [
      "create",
      "cluster",
      "--name",
      name,
      "--kubeconfig",
      p.config,
      "--image",
      lock.node,
      "--config",
      "-",
    ],
    {
      env: { KUBECONFIG: p.config },
      input: stringify(spec),
      timeout: 300000,
    },
  );
  chmodSync(p.config, 0o600);
  const cfg = readFileSync(p.config);

  validateConfig(parse(cfg.toString()), s);
  s.hash = sha(cfg);
  const node = nodeInfo(s);

  s.nodeId = node.Id;
  assert(
    node.Config.Labels["io.x-k8s.kind.cluster"] === s.name &&
      node.Config.Labels["io.x-k8s.kind.role"] === "control-plane",
  );
  const ns = {
    apiVersion: "v1",
    kind: "Namespace",
    metadata: { name: s.namespace, labels: { "tradeflow.local/id": id } },
  };
  const created = JSON.parse(
    run(
      "kubectl",
      [
        "--kubeconfig",
        p.config,
        "--context",
        s.context,
        "--namespace",
        s.namespace,
        "create",
        "-f",
        "-",
        "-o",
        "json",
      ],
      {
        env: { KUBECONFIG: p.config },
        input: JSON.stringify(ns),
      },
    ),
  );

  s.uid = created.metadata.uid;
  verifyIdentity(s, node, created);
  save(p.state, s);
  const c = client(p, s);

  c.guard();

  return c;
}
