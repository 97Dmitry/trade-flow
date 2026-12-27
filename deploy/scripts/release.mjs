import assert from "node:assert/strict";
import { statfsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "./images.mjs";
import { prepare } from "./addons.mjs";
import { budget, values } from "./render.mjs";
import { checkDocker, docker } from "./local.mjs";
import { provision } from "./secrets.mjs";
import { demo, ledger } from "./jobs.mjs";
import { round } from "../../scripts/lib/round.mjs";
import { version } from "../../scripts/lib/docs-version.mjs";
import { recoverRedis } from "./evict.mjs";
import { verifiedBackup } from "./backup.mjs";
import { projections, stage, verifyProjection } from "./projections.mjs";

export function estimate(opts, c) {
  const host = checkDocker();
  const fs = statfsSync(".");

  host.diskMiB = Math.floor((fs.bavail * fs.bsize) / 1048576);

  if (c) {
    c.guard();
    const [node] = c.get("nodes").items;

    assert.equal(node.metadata.name, c.s.name + "-control-plane");
    const a = node.status.allocatable;
    if (/^\d+Ki$/.test(a.memory))
      host.memoryMiB = Math.min(host.memoryMiB, Math.floor(parseInt(a.memory) / 1024));
    if (/^\d+Ki$/.test(a["ephemeral-storage"]))
      host.diskMiB = Math.min(host.diskMiB, Math.floor(parseInt(a["ephemeral-storage"]) / 1024));

    const mem = docker("exec", c.s.nodeId, "cat", "/sys/fs/cgroup/memory.max");
    const [cpu, unit] = docker("exec", c.s.nodeId, "cat", "/sys/fs/cgroup/cpu.max").split(" ");
    if (mem !== "max") host.memoryMiB = Math.min(host.memoryMiB, Math.floor(Number(mem) / 1048576));
    if (cpu !== "max") host.cpu = Math.min(host.cpu, Number(cpu) / Number(unit));
  }

  return { ...budget(opts, host), host };
}

export function base(c) {
  return "http://127.0.0.1:" + c.s.port;
}

export async function ready(c) {
  const deadline = performance.now() + 45000;

  while (performance.now() < deadline) {
    const res = await fetch(base(c) + "/api/v1/health/ready", {
      signal: AbortSignal.timeout(1800),
      redirect: "manual",
    }).catch(() => null);

    await res?.body?.cancel();
    if (res?.status === 200) return;
    await delay(600);
  }

  throw Error("Входной контроллер не отдаёт готовый API");
}

export function status(c) {
  const pods = c
    .get("pods")
    .items.filter((p) => p.status.phase !== "Succeeded")
    .map((p) => ({
      pod: p.metadata.name,
      phase: p.status.phase,
      containers: (p.status.containerStatuses ?? []).map((s) => ({
        ready: s.ready,
        restarts: s.restartCount,
        reason:
          s.state.waiting?.reason ?? s.state.terminated?.reason ?? s.lastState.terminated?.reason,
      })),
      pending: p.status.conditions?.find((x) => x.type === "PodScheduled" && x.status === "False")
        ?.reason,
    }));

  return {
    name: c.s.name,
    profile: c.s.profile,
    mode: c.s.mode,
    url: base(c),
    release: c.s.release?.tag,
    paused: !!c.s.paused,
    pods,
    volumes: c.get("pvc").items.map((x) => ({ name: x.metadata.name, state: x.status.phase })),
    hpa: c.get("hpa").items.map((h) => ({
      name: h.metadata.name,
      replicas: h.status.currentReplicas,
      desired: h.status.desiredReplicas,
    })),
  };
}

function waitForApplications(c) {
  const filter = ["-l", "tradeflow.local/tier=application"];

  assert(
    c.get("deployments", ...filter).items.every((d) => d.spec.replicas === 0),
    "Остались рабочие реплики приложений",
  );

  // Уменьшение replicas не дожидается завершения транзакций в старых Pod.
  if (c.get("pods", ...filter).items.length) {
    c.kube(["wait", "--for=delete", "pods", ...filter, "--timeout=55s"], { timeout: 65000 });
    assert.equal(c.get("pods", ...filter).items.length, 0, "Не завершились Pod приложений");
  }
}

export function data(c, paused = false, started = performance.now()) {
  if (paused) {
    waitForApplications(c);
    console.log(
      JSON.stringify({
        profile: c.s.profile,
        mode: c.s.mode,
        stopApplicationsMs: Math.ceil(performance.now() - started),
      }),
    );
  }

  const chart = "local-data";

  // PVC архива привязывается к узлу только при первом запуске соответствующей Job.
  c.helm([
    "upgrade",
    "--install",
    chart,
    "deploy/charts/" + chart,
    ...values(chart, { ...c.s, paused }),
    "--history-max",
    "5",
  ]);
  if (!paused) recoverRedis(c);

  for (const db of c.get("statefulsets").items) {
    c.kube(["rollout", "status", "statefulset/" + db.metadata.name, "--timeout=300s"], {
      timeout: 320000,
    });
  }
}

export function applications(c, release, options = {}) {
  assert.equal(c.s.mode, "helm", "Владелец приложения — GitOps");
  const params = { ...c.s, tag: release.tag, paused: false, ...options };

  c.helm(
    [
      "upgrade",
      "--install",
      "tradeflow",
      "deploy/charts/tradeflow",
      ...values("tradeflow", params),
      "--atomic",
      "--wait",
      "--wait-for-jobs",
      "--timeout",
      "300s",
      "--history-max",
      "12",
    ],
    { timeout: 640000 },
  );
}

export function revision(c) {
  const latest = JSON.parse(c.helm(["history", "tradeflow", "--max", "1", "-o", "json"])).at(-1);

  assert.equal(latest.status, "deployed");
  assert(Number.isSafeInteger(latest.revision) && latest.revision > 0);

  return latest.revision;
}

export function checkImages(c, release, writer = release) {
  const apps = c.get("deployments", "-l", "tradeflow.local/tier=application").items;
  const images = { api: "api", web: "web", worker: "worker" };
  if (c.s.profile !== "core")
    Object.assign(images, { relay: "worker", "notifications-delivery": "notifications-delivery" });
  if (["analytics", "full"].includes(c.s.profile))
    Object.assign(images, { "analytics-api": "analytics", "analytics-consumer": "analytics" });
  if (["search", "full"].includes(c.s.profile))
    Object.assign(images, { search: "search-reader", "search-indexer": "search-indexer" });
  assert.deepEqual(
    apps.map((a) => a.metadata.name).sort(),
    Object.keys(images).sort(),
    "Состав выпуска не соответствует профилю",
  );

  for (const app of apps) {
    const role = app.metadata.name;
    const expected = ["api", "worker", "relay"].includes(role) ? writer : release;
    const containers = app.spec.template.spec.containers;

    assert.equal(containers.length, 1);
    assert.equal(containers[0].name, role);
    assert.equal(
      containers[0].image,
      `tradeflow-${images[role]}:${expected.tag}`,
      `У ${role} другой образ`,
    );
    c.kube(["rollout", "status", "deployment/" + role, "--timeout=120s"]);
  }
}

async function backTo(c, release) {
  assert.equal(c.s.mode, "helm");
  assert(release?.tag.startsWith("tf-" + c.s.id + "-") && Number.isSafeInteger(release.revision));
  const config = JSON.parse(
    c.helm(["get", "values", "tradeflow", "--revision", String(release.revision), "-o", "json"]),
  );

  assert(
    config.tag === release.tag && !config.paused && !config.writerTag,
    "Нет сохранённого выпуска",
  );
  c.helm(
    [
      "rollback",
      "tradeflow",
      String(release.revision),
      "--wait",
      "--no-hooks",
      "--timeout",
      "300s",
    ],
    { timeout: 330000 },
  );
  checkImages(c, release);
  await ready(c);
  const result = { ...release, revision: revision(c) };

  c.s.release = result;
  c.s.engine = config.engine ?? "postgres";
  c.s.analytics = config.analytics ?? false;
  c.persist();
  for (const name of projections(c.s.profile)) await verifyProjection(c, result, name);
  await ledger(c);

  return result;
}

export async function rollback(c) {
  assert.equal(c.s.mode, "helm");
  assert(c.s.previous && !c.s.paused, "Предыдущая версия не найдена");
  const current = c.s.release;
  const rolled = await backTo(c, c.s.previous);

  c.s.previous = current;
  c.persist();
  console.log("Возвращён проверенный выпуск:", rolled.tag, rolled.revision);
}

export async function deploy(c) {
  assert.equal(c.s.mode, "helm");
  assert(c.s.release && !c.s.paused, "Для обновления нужен работающий выпуск");
  const next = candidate(c);
  const previous = { ...c.s.release, revision: revision(c) };

  checkImages(c, previous);
  await verifiedBackup(c);

  try {
    applications(c, next, { writerTag: previous.tag });
    checkImages(c, next, previous);
    await ready(c);
    for (const name of projections(c.s.profile)) await verifyProjection(c, next, name);
    applications(c, next);
    checkImages(c, next);
    await ready(c);
    c.s.release = { ...next, revision: revision(c) };
    await ledger(c);
  } catch (error) {
    await backTo(c, previous);
    throw error;
  }

  c.s.previous = previous;
  delete c.s.candidate;
  c.persist();
  console.log("Выпуск проверен:", c.s.release.tag, c.s.release.revision);
}

export function infrastructure(c) {
  const b = estimate(c.s, c);

  console.log(JSON.stringify(b));
  assert(
    Object.values(b.free).every((v) => v >= 0),
    "Недостаточный бюджет для запуска профиля",
  );
  if (!c.s.ready) prepare(c);
  c.edgeNamespace();
  c.s.nodeAddress = c
    .get("nodes")
    .items[0].status.addresses.find((x) => x.type === "InternalIP").address;
  provision(c);
  console.log("Подготовка хранилищ:", c.s.profile);
  data(c);
}

export function candidate(c) {
  if (c.s.candidate?.source !== version()) {
    c.s.candidate = build(c);
    c.persist();
  }

  return c.s.candidate;
}

export async function up(c) {
  assert.equal(c.s.mode, "helm");
  if (c.s.release && !c.s.paused) await verifiedBackup(c);
  infrastructure(c);
  const release = c.s.release ?? candidate(c);

  console.log("Миграции и запуск:", release.tag);
  const names = projections(c.s.profile);
  if (names.length) {
    const disabled = { analytics: false, engine: "postgres" };

    if (!c.s.release) {
      applications(c, release, { ...disabled, projectionReady: false });
      for (const name of names) await stage(c, release, name);
    }

    applications(c, release, { ...disabled, projectionReady: true });
    // При возобновлении сохраняем группы, идентификаторы топиков и исходный архив.
    // При ошибке чтение из проекций остаётся выключенным до следующей сверки.
    for (const name of names) await verifyProjection(c, release, name, !c.s.release);
    const active = {
      analytics: names.includes("analytics"),
      engine: names.includes("search") ? "opensearch" : "postgres",
    };

    applications(c, release, active);
    Object.assign(c.s, active);
  } else applications(c, release);
  checkImages(c, release);
  await ready(c);
  c.s.release = { ...release, revision: revision(c) };
  c.s.paused = false;
  if (c.s.candidate?.tag === release.tag) delete c.s.candidate;
  c.persist();
  await ledger(c);
  console.log("Стенд готов:", base(c));
}

export async function smoke(c) {
  assert(c.s.release && !c.s.paused);
  await ready(c);
  const result = await round(base(c), await demo(c), {
    analytics: c.s.analytics,
    engine: c.s.engine,
  });

  await ledger(c);
  console.log(JSON.stringify({ profile: c.s.profile, ...result, ledger: true }));

  return result;
}

export function down(c, disposable) {
  if (disposable) {
    c.destroy();

    return;
  }

  assert.equal(c.s.mode, "helm");
  const started = performance.now();
  if (c.s.release) applications(c, c.s.release, { paused: true });
  if (c.s.provisioned) data(c, true, started);
  c.s.paused = true;
  c.persist();
  console.log("Остановлены приложения и хранилища. Тома и кластер сохранены.");
}
