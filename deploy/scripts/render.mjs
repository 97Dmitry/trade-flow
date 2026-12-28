import assert from "node:assert/strict";
import { parseAllDocuments } from "yaml";
import { profiles } from "./cluster.mjs";
import { run } from "./local.mjs";

export { profiles };

export const headlampResources = {
  requests: { cpu: "100m", memory: "128Mi", "ephemeral-storage": "128Mi" },
  limits: { cpu: "500m", memory: "384Mi", "ephemeral-storage": "160Mi" },
};

export function values(
  chart,
  {
    profile = "core",
    staging,
    observability,
    devtools,
    mode = "helm",
    port,
    tag,
    nodeAddress,
    engine,
    analytics,
    writerTag,
    paused,
    rollout,
    projectionReady,
  },
) {
  assert(profiles.includes(profile) && ["local-data", "tradeflow"].includes(chart));
  const files = [
    "local/" + profile,
    ...(staging ? ["staging/values"] : []),
    ...(observability ? ["local/observability"] : []),
  ];
  const args = files.flatMap((f) => ["-f", "deploy/environments/" + f + ".yaml"]);
  const inputs =
    chart === "tradeflow"
      ? {
          mode,
          devtools,
          publicPort: port,
          tag,
          nodeAddress,
          engine,
          analytics,
          writerTag,
          rollout,
          paused,
          projectionReady,
        }
      : { paused };

  for (const [key, value] of Object.entries(inputs))
    if (value !== undefined) {
      assert(/^[a-zA-Z0-9.-]*$/.test(String(value)), `Недопустимое значение ${key}`);
      args.push(typeof value === "string" ? "--set-string" : "--set", key + "=" + value);
    }

  return args;
}

export function render(chart, opts = {}, extra = []) {
  return run("helm", [
    "template",
    chart,
    "deploy/charts/" + chart,
    "--namespace",
    opts.namespace ?? "tf-render",
    ...values(chart, opts),
    ...extra,
  ]);
}

export function documents(raw) {
  return parseAllDocuments(raw)
    .map((d) => {
      assert.equal(d.errors.length, 0, d.errors[0]?.message);

      return d.toJS();
    })
    .filter(Boolean);
}

const size = (value) => {
  const m = /^(\d+)(Ki|Mi|Gi)$/.exec(value);

  assert(m, "Неизвестная единица памяти: " + value);

  return Number(m[1]) * { Ki: 1 / 1024, Mi: 1, Gi: 1024 }[m[2]];
};

const zero = () => ({ cpuMilli: 0, memoryMiB: 0 });

function add(sum, r, count) {
  assert(/^\d+m$/.test(r.cpu));
  sum.cpuMilli += parseInt(r.cpu, 10) * count;
  sum.memoryMiB += size(r.memory) * count;
}

export function budget(opts = {}, host) {
  // При возобновлении нужны ресурсы полного профиля, включая временно снятые HPA.
  // Ingress, RBAC и сетевые правила нужны и при отдельном владельце приложений.
  const target = { ...opts, mode: "helm", paused: false };
  const resources = ["tradeflow", "local-data"].flatMap((chart) =>
    documents(render(chart, target)),
  );
  const hpa = new Map(
    resources
      .filter((o) => o.kind === "HorizontalPodAutoscaler")
      .map((o) => [o.metadata.name, o.spec]),
  );
  const requests = zero(),
    limits = zero(),
    peak = zero(),
    peakLimits = zero(),
    surge = zero();
  let diskMiB = 0;

  for (const { kind, spec, metadata } of resources) {
    if (kind === "PersistentVolumeClaim") diskMiB += size(spec.resources.requests.storage);
    if (!["Deployment", "StatefulSet", "Job"].includes(kind)) continue;
    for (const claim of spec.volumeClaimTemplates ?? [])
      diskMiB += size(claim.spec.resources.requests.storage);
    const scale = hpa.get(metadata.name);
    const base = kind === "Job" ? 0 : (scale?.minReplicas ?? spec.replicas ?? 1);
    const extra =
      spec.strategy?.rollingUpdate?.maxSurge ?? (kind === "Deployment" && !spec.strategy ? 1 : 0);
    const maximum = (scale?.maxReplicas ?? spec.replicas ?? 1) + extra;

    for (const { resources: r } of spec.template.spec.containers) {
      add(requests, r.requests, base);
      add(limits, r.limits, base);
      add(peak, r.requests, maximum);
      add(peakLimits, r.limits, maximum);
      add(surge, r.requests, extra);
    }
  }

  // Сборку и генератор не совмещаем. Пик учитывает все Job, хотя hooks идут последовательно.
  const reserve = {
    system: { cpuMilli: 1200, memoryMiB: 2560 },
    buildOrLoad: { cpuMilli: 1500, memoryMiB: 2048 },
    imagesMiB: 12288,
  };

  if (opts.mode === "gitops") {
    reserve.system.cpuMilli += 1000;
    reserve.system.memoryMiB += 2048;
    reserve.imagesMiB += 3072;
  }

  if (opts.headlamp || opts.devtools) {
    add(peak, headlampResources.requests, 1);
    add(peakLimits, headlampResources.limits, 1);
    reserve.imagesMiB += 512;
    diskMiB += size(headlampResources.limits["ephemeral-storage"]);
  }

  const required = {
    cpuMilli: peak.cpuMilli + reserve.system.cpuMilli + reserve.buildOrLoad.cpuMilli,
    memoryMiB: peak.memoryMiB + reserve.system.memoryMiB + reserve.buildOrLoad.memoryMiB,
    diskMiB: diskMiB + reserve.imagesMiB,
  };
  const free = host
    ? {
        cpuMilli: host.cpu * 1000 - required.cpuMilli,
        memoryMiB: host.memoryMiB - required.memoryMiB,
        ...(host.diskMiB ? { diskMiB: host.diskMiB - required.diskMiB } : {}),
      }
    : undefined;
  const pg = {
    max: 160,
    app: 10 * (hpa.get("api").maxReplicas + 1 + 2 + (opts.devtools ? 1 : 0)),
    jobs: 20,
    integration: (opts.profile ?? "core") === "core" ? 0 : 2 * (5 + 3 * 2 + 4),
  };

  assert(pg.app + pg.jobs + pg.integration < pg.max - 3);

  return {
    profile: opts.profile ?? "core",
    mode: opts.mode ?? "helm",
    requests,
    limits,
    peak,
    peakLimits,
    surge,
    diskMiB,
    reserve,
    required,
    free,
    pg,
  };
}
