import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { run, save } from "./local.mjs";

// Под cgroup v2 максимум памяти Pod включает запуск и файловый кеш.
// Снимок Metrics API показывает отдельно текущую нагрузку без этого пика.
function peaks(c) {
  const raw = run(
    "docker",
    [
      "exec",
      c.s.nodeId,
      "sh",
      "-ec",
      `
    find /sys/fs/cgroup -name '*pod*.slice' -type d | while read -r pod; do
      if test -r "$pod/memory.peak"; then printf '%s %s\\n' "$pod" "$(cat "$pod/memory.peak")"; fi
    done`,
    ],
    { allowFailure: true, quiet: true },
  );
  const values = new Map();

  for (const line of raw?.split("\n") ?? []) {
    const m = line.match(/pod([0-9a-f_]{36})\.slice (\d+)$/);
    if (m) values.set(m[1].replaceAll("_", "-"), Math.ceil(Number(m[2]) / 1048576));
  }

  return values;
}

function pending(event) {
  const details = event.message ?? "";

  return (
    details.match(
      /Insufficient (?:cpu|memory|ephemeral-storage)|unbound immediate PersistentVolumeClaims|untolerated taint|Too many pods|node affinity conflict|didn't match Pod's node affinity/gi,
    ) ?? [event.reason]
  );
}

// События остаются после удаления краткоживущей Job. Сообщение kubelet
// может содержать локальные пути и другие сведения о соседних процессах.
export function lastPanelEviction(c) {
  const events = c.get("events", "--field-selector=reason=Evicted", "--request-timeout=5s");
  let last;

  for (const event of events.items) {
    const pod = event.involvedObject;
    if (
      event.reason !== "Evicted" ||
      pod?.kind !== "Pod" ||
      pod.namespace !== c.s.namespace ||
      !/^tf-headlamp-[a-f0-9]{12}-[a-z0-9]{5}$/.test(pod.name)
    )
      continue;

    const date = Date.parse(
      event.series?.lastObservedTime ??
        event.lastTimestamp ??
        event.eventTime ??
        event.metadata?.creationTimestamp,
    );
    if (!Number.isFinite(date)) continue;

    const at = new Date(date).toISOString();
    if (last && last.at >= at) continue;

    const text = event.message ?? "";
    const cause = /emptydir/i.test(text)
      ? "emptyDir"
      : (text.match(/\b(?:memory|ephemeral-storage|pid|inodes)\b/i)?.[0].toLowerCase() ??
        "unknown");

    last = { at, cause };
  }

  return last;
}

export function report(c, stage) {
  c.guard();
  const peak = peaks(c);
  const usage = c.kube(["top", "pods", "--no-headers"], { allowFailure: true, quiet: true });
  const top = new Map(
    usage?.split("\n").map((line) => {
      const [name, cpu, memory] = line.trim().split(/\s+/);

      return [name, { cpu, memory }];
    }) ?? [],
  );
  const pods = c
    .get("pods")
    .items.filter((p) => p.status.phase !== "Succeeded")
    .map((p) => {
      const { name, uid } = p.metadata;

      return {
        name,
        phase: p.status.phase,
        ...top.get(name),
        peakMiB: peak.get(uid),
        reasons: (p.status.containerStatuses ?? []).flatMap((s) =>
          [
            s.state?.waiting?.reason,
            s.lastState?.terminated?.reason,
            s.state?.terminated?.reason,
          ].filter(Boolean),
        ),
      };
    });
  const incidents = c
    .get("events")
    .items.filter((e) =>
      ["FailedScheduling", "OOMKilling", "OOMKilled", "Evicted", "FailedMount"].includes(e.reason),
    )
    .map((e) => ({
      pod: e.involvedObject.name,
      reason: e.reason,
      detail: pending(e),
      count: e.count,
    }));
  const data = {
    stage,
    at: new Date().toISOString(),
    profile: c.s.profile,
    mode: c.s.mode,
    release: c.s.release?.tag,
    images: c.s.release?.images,
    configs: c.s.release?.configs,
    pods,
    incidents,
  };
  const dir = join("artifacts", "k8s", c.s.namespace);

  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, `${Date.now()}-${stage}.json`);

  save(path, data);
  console.log(JSON.stringify({ path, stage, pods, incidents }));

  return data;
}
