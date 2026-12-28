import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { lstatSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { load, pinned } from "./addons.mjs";
import {
  applicationPods,
  controlledBy,
  headlampJob,
  lifetime,
  operatorAccess,
  serverAccess,
  validateSession,
} from "./headlamp.mjs";
import { docker, lock, random, sha } from "./local.mjs";
import { checkImages, estimate } from "./release.mjs";

function prepare(c, port) {
  c.guard();
  validateSession(c.s, port);
  assert.equal(c.get("jobs", "-l", "app=headlamp").items.length, 0, "Панель уже запущена");
  cleanExpired(c);
  const { free } = estimate({ ...c.s, devtools: !!c.s.release.devtools, headlamp: true }, c);

  assert(
    Object.values(free).every((v) => v >= 0),
    "Недостаточный бюджет для Headlamp",
  );
  checkImages(c, c.s.release);
  const tag = pinned(lock.images.headlamp);

  load(c, [tag]);
  // При повторном запуске на узле уже может быть образ с таким же тегом.
  const { images } = JSON.parse(docker("exec", c.s.nodeId, "crictl", "images", "--output", "json"));
  const actual = images.filter((i) => i.repoTags?.includes(tag));

  assert(actual.length === 1 && actual[0].id === lock.headlampConfig, "Подменён образ Headlamp");
}

function create(c, manifest) {
  return JSON.parse(
    c.kube(["create", "-f", "-", "-o", "json"], {
      input: JSON.stringify(manifest),
      quiet: true,
    }),
  );
}

async function serverPod(c, job) {
  const selector = "tradeflow.local/session=" + job.metadata.name;
  const deadline = Date.now() + 60000;

  do {
    const matches = c.get("pods", "-l", selector).items;

    if (matches.length) {
      assert.equal(matches.length, 1);
      const pod = c.get("pod", matches[0].metadata.name);

      assert(controlledBy(pod, job) && pod.spec.serviceAccountName === job.metadata.name);
      assert(
        !pod.metadata.deletionTimestamp && !["Failed", "Succeeded"].includes(pod.status.phase),
        "Pod Headlamp завершился при запуске",
      );
      if (pod.status.conditions?.some((x) => x.type === "Ready" && x.status === "True")) return pod;
    }

    await delay(600);
  } while (Date.now() < deadline);

  throw Error("Pod Headlamp не готов за минуту");
}

function grant(c, pod) {
  const list = (kind) =>
    c.get(kind, "-l", "tradeflow.local/tier=application").items.map((item) => ({ ...item, kind }));
  const names = applicationPods(c.s, list("Deployment"), list("ReplicaSet"), list("Pod"));
  const access = operatorAccess(pod, names);

  for (const manifest of access) create(c, manifest);

  return access[0].metadata.name;
}

const sessionName = /^tf-headlamp-[a-f0-9]{12}$/;

function privateFile(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });

  if (
    stat?.isFile() &&
    stat.nlink === 1 &&
    stat.uid === process.getuid() &&
    (stat.mode & 0o7777) === 0o600 &&
    stat.size > 0 &&
    stat.size <= 16384
  )
    return stat;
}

export function recordToken(c, name, operator, status) {
  assert(sessionName.test(name) && new RegExp(`^${name}-[a-z0-9]{5}-operator$`).test(operator));
  const expires = Date.parse(status?.expirationTimestamp);
  const ttl = expires - Date.now();

  assert(
    typeof status?.token === "string" && status.token && ttl > 0 && ttl <= lifetime * 1000,
    "Недопустимый срок действия токена",
  );
  const file = join(c.dir, name + ".token");
  const options = { flag: "wx", mode: 0o600 };

  writeFileSync(file, status.token, options);

  try {
    const { dev, ino } = privateFile(file);
    const receipt = {
      name,
      operator,
      expires,
      cluster: c.s.id,
      uid: c.s.uid,
      hash: c.s.hash,
      dev,
      ino,
      digest: sha(status.token),
    };

    writeFileSync(join(c.dir, name + ".session"), JSON.stringify(receipt), options);

    return file;
  } catch {
    if (privateFile(file) && sha(readFileSync(file)) === sha(status.token)) rmSync(file);
    throw Error("Не удалось записать сведения о сеансе Headlamp");
  }
}

function checkedFiles(c, name, expiredOnly) {
  if (!sessionName.test(name)) return;

  const receipt = join(c.dir, name + ".session");
  const file = join(c.dir, name + ".token");
  if (!privateFile(receipt)) return;

  const raw = readFileSync(receipt, "utf8");
  let r;

  try {
    r = JSON.parse(raw);
  } catch {
    return;
  }

  if (
    r?.name !== name ||
    r.cluster !== c.s.id ||
    r.uid !== c.s.uid ||
    r.hash !== c.s.hash ||
    !new RegExp(`^${name}-[a-z0-9]{5}-operator$`).test(r.operator) ||
    !Number.isSafeInteger(r.expires) ||
    r.expires <= 0
  )
    return;

  if (expiredOnly) {
    if (r.expires > Date.now()) return;
    for (const [kind, resource] of [
      ["job", name],
      ["serviceaccount", r.operator],
    ])
      if (c.kube(["get", kind, resource, "--ignore-not-found", "-o", "name"], { quiet: true }))
        return;
  }

  // Сверяем обе записи после сетевых запросов: имя файла само по себе не доказывает владение.
  const stat = privateFile(file);
  if (!stat || stat.ino !== r.ino || stat.dev !== r.dev || sha(readFileSync(file)) !== r.digest)
    return;
  if (!privateFile(receipt) || readFileSync(receipt, "utf8") !== raw) return;

  return { file, receipt, expires: r.expires, pod: r.operator.slice(0, -"-operator".length) };
}

export function currentToken(c, name) {
  const files = checkedFiles(c, name, false);

  assert(files && files.expires > Date.now(), "Файл входа Headlamp недоступен или устарел");

  return { file: files.file, expires: files.expires, pod: files.pod };
}

function removeToken(c, name, expiredOnly) {
  const files = checkedFiles(c, name, expiredOnly);
  if (!files) return;

  const { file, receipt } = files;

  rmSync(file);
  rmSync(receipt);
}

export function cleanExpired(c) {
  c.guard();

  for (const entry of readdirSync(c.dir)) {
    const name = entry.slice(0, -".session".length);
    if (entry.endsWith(".session") && sessionName.test(name)) removeToken(c, name, true);
  }
}

function writeToken(c, name, operator) {
  const raw = c.kube(["create", "token", operator, `--duration=${lifetime}s`, "-o", "json"], {
    quiet: true,
  });
  // Даже при неожиданном формате вывода не включаем его в исключение.
  let status;

  try {
    ({ status } = JSON.parse(raw));
  } catch {
    throw Error("Не удалось проверить срок действия токена");
  }

  return recordToken(c, name, operator, status);
}

function forward(c, pod, port, local) {
  c.guard();
  assert.equal(
    c.get("pod", pod.metadata.name).metadata.uid,
    pod.metadata.uid,
    "Pod панели сменился",
  );
  const child = spawn(
    "kubectl",
    [
      "--kubeconfig",
      c.config,
      "--context",
      c.s.context,
      "--namespace",
      c.s.namespace,
      "port-forward",
      "--address",
      "127.0.0.1",
      "pod/" + pod.metadata.name,
      `${local}:${port}`,
    ],
    {
      stdio: ["ignore", "pipe", "ignore"],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        KUBECONFIG: c.config,
        LANG: "C.UTF-8",
      },
    },
  );
  const closed = new Promise((resolve) => {
    child.once("error", resolve);
    child.once("close", resolve);
  });
  // Не передаём токен, если порт уже слушает другой процесс.
  const ready = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error("Таймаут проброса порта Headlamp")), 15000);
    let output = "";

    child.stdout.on("data", (chunk) => {
      output = (output + chunk).slice(-512);

      const match = /^Forwarding from 127\.0\.0\.1:(\d{1,5}) -> (\d{1,5})\r?\n/m.exec(output);
      if (!match || Number(match[2]) !== port) return;

      const bound = Number(match[1]);

      if (bound >= 1024 && bound <= 65535 && (!local || bound === local)) {
        clearTimeout(timeout);
        resolve(bound);
      }
    });
    closed.then(() => {
      clearTimeout(timeout);
      reject(Error("Не удалось открыть порт Headlamp"));
    });
  });

  return { ready, closed, stop: () => child.kill() };
}

function remove(c, job) {
  const current = c.kube(["get", "job", job.metadata.name, "--ignore-not-found", "-o", "json"]);
  if (!current) return;
  assert.equal(JSON.parse(current).metadata.uid, job.metadata.uid, "UID Job Headlamp изменился");
  c.kube([
    "delete",
    "job",
    job.metadata.name,
    "--ignore-not-found",
    "--cascade=foreground",
    "--timeout=60s",
  ]);
}

export async function responds(url, timeout = 3000) {
  try {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(timeout) });

    await response.body?.cancel();

    return response.status === 200;
  } catch {
    return false;
  }
}

export async function withHeadlamp(c, port, use, bridge) {
  if (bridge) assert(c.s.disposable && typeof use === "function");
  prepare(c, port);
  const name = "tf-headlamp-" + random(6);
  const url = `http://127.0.0.1:${port}`;
  const { promise: stopped, resolve: stop } = Promise.withResolvers();
  let job,
    tunnel,
    written = false;

  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  try {
    job = create(c, headlampJob(c.s, name, port));
    for (const manifest of serverAccess(c.s, job)) create(c, manifest);
    const pod = await serverPod(c, job);
    const operator = grant(c, pod);

    // На одноразовом стенде оба конца SSH находятся на одной машине.
    // Внешний порт должен совпадать с портом Headlamp для проверки Host.
    tunnel = forward(c, pod, port, bridge ? "" : port);
    const local = await tunnel.ready;

    const connect = async () => {
      assert(await responds(url, 8000), "Headlamp не отвечает");
      const tokenFile = writeToken(c, name, operator);

      written = true;
      const closed = Promise.race([stopped, tunnel.closed]);
      if (use) return await use({ name, url, tokenFile, operator }, closed);
      console.log(`Headlamp: ${url} · namespace ${c.s.namespace}`);
      console.log(
        `Токен для входа: ${tokenFile} (файл 0600). Завершение: Ctrl+C или через 30 минут.`,
      );
      await closed;
    };

    if (bridge) return await bridge(c, port, local, connect);

    return await connect();
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    tunnel?.stop();

    try {
      if (written) removeToken(c, name, false);
    } finally {
      if (job) remove(c, job);
      await tunnel?.closed;
    }
  }
}
