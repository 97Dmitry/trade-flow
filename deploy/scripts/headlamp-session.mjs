import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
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
import { docker, lock, random } from "./local.mjs";
import { checkImages, estimate } from "./release.mjs";

function prepare(c, port) {
  c.guard();
  validateSession(c.s, port);
  assert.equal(c.get("jobs", "-l", "app=headlamp").items.length, 0, "Панель уже запущена");
  const { free } = estimate({ ...c.s, headlamp: true }, c);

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

function writeToken(c, operator, file) {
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

  const ttl = Date.parse(status?.expirationTimestamp) - Date.now();

  assert(status?.token && ttl > 0 && ttl <= lifetime * 1000, "Недопустимый срок действия токена");
  writeFileSync(file, status.token, { flag: "wx", mode: 0o600 });
}

function forward(c, pod, port) {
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
      `${port}:${port}`,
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

      if (output.includes(`Forwarding from 127.0.0.1:${port} -> ${port}`)) {
        clearTimeout(timeout);
        resolve();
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

export async function withHeadlamp(c, port, use) {
  prepare(c, port);
  const name = "tf-headlamp-" + random(6);
  const tokenFile = join(c.dir, name + ".token");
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

    tunnel = forward(c, pod, port);
    await tunnel.ready;
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(8000) });

    await response.body?.cancel();
    assert(response.ok, "Headlamp не отвечает");
    writeToken(c, operator, tokenFile);
    written = true;
    if (use) return await use({ url, tokenFile, operator });
    console.log(`Headlamp: ${url} · namespace ${c.s.namespace}`);
    console.log(
      `Токен для входа: ${tokenFile} (файл 0600). Завершение: Ctrl+C или через 30 минут.`,
    );
    await Promise.race([stopped, tunnel.closed]);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    tunnel?.stop();
    if (written) rmSync(tokenFile, { force: true });
    if (job) remove(c, job);
    await tunnel?.closed;
  }
}
