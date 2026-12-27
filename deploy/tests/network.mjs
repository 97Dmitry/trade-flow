import assert from "node:assert/strict";
import { job } from "../scripts/jobs.mjs";
import { until } from "./support.mjs";

// Подключения только к фиксированным адресам сервисов своего тестового namespace.
async function connections() {
  const { createConnection } = require("node:net");
  const { lookup } = require("node:dns/promises");
  async function check(host, port) {
    const { address } = await lookup(host, { family: 4 });

    return new Promise((resolve) => {
      const s = createConnection({ host: address, port });

      const end = (result) => {
        s.destroy();
        resolve(result);
      };

      s.setTimeout(2500, () => end("timeout"));
      s.once("error", (e) => end(e.code));
      s.once("connect", () => end("open"));
    });
  }

  const out = await Promise.all([
    check("postgres", 5432),
    check("redis", 6379),
    check("api", 3001),
  ]);

  console.log(JSON.stringify(out));
}

// KUBE-06: один и тот же образ без паролей, с разными метками. Проверяем
// достижимость того же IP при разрешённой паре, чтобы исключить неготовность БД.
export async function network(c) {
  const options = { credentials: null, command: ["node", "-e", `(${connections})()`], timeout: 30 };
  const [allowed, denied] = await Promise.all([
    job(c, "inventory", options),
    job(c, "isolation", options),
  ]);

  assert.deepEqual(allowed, ["open", "timeout", "timeout"]);
  assert.deepEqual(denied, ["timeout", "timeout", "timeout"]);
  const pods = c.get("pods", "-l", "tradeflow.local/tier=application").items;

  assert(pods.length >= 3);

  for (const pod of pods) {
    assert.equal(pod.spec.automountServiceAccountToken, false);
    assert.equal(pod.spec.securityContext.runAsNonRoot, true);
    assert.equal(pod.spec.securityContext.seccompProfile.type, "RuntimeDefault");

    for (const { securityContext: s } of pod.spec.containers) {
      assert.equal(s.allowPrivilegeEscalation, false);
      assert.equal(s.readOnlyRootFilesystem, true);
      assert(s.capabilities.drop.includes("ALL"));
    }
  }

  console.log(JSON.stringify({ inventory: allowed, isolation: denied, restricted: pods.length }));
  console.log("TF-CHECK deploy/tests/network.mjs#network");
}

function get(c, url) {
  const out = c.kube(["exec", "deployment/grafana", "--", "wget", "-T", "4", "-qO-", url], {
    quiet: true,
    allowFailure: true,
  });
  if (!out) return;

  try {
    return JSON.parse(out);
  } catch {
    return;
  }
}

const query = (c, expression) =>
  get(c, "http://prometheus:9090/api/v1/query?query=" + encodeURIComponent(expression))?.data
    ?.result;

export async function targetsForPods(c, replicas) {
  assert(c.s.observability);
  const ports = new Map(
    c
      .get("service")
      .items.filter((s) => s.metadata.name.startsWith("metrics-pods-"))
      .map((s) => {
        assert.equal(s.spec.clusterIP, "None");

        return [s.spec.selector.app, s.spec.ports[0].port];
      }),
  );

  assert(ports.has("worker") && ports.has("api") && !ports.has("web"));

  return until(
    "Prometheus: отдельная живая цель на каждый готовый Pod",
    () => {
      const expected = c
        .get("pods", "-l", "tradeflow.local/tier=application")
        .items.filter(
          (p) =>
            !p.metadata.deletionTimestamp &&
            ports.has(p.metadata.labels.app) &&
            p.status.conditions?.some((x) => x.type === "Ready" && x.status === "True"),
        )
        .map((p) => {
          const job = p.metadata.labels.app;

          return {
            job,
            instance: p.status.podIP + ":" + ports.get(job),
            uid: p.metadata.uid,
            name: p.metadata.name,
          };
        });
      if (new Set(expected.map((x) => x.job)).size !== ports.size) return;

      const api = expected.filter((x) => x.job === "api");
      if (replicas && api.length !== replicas) return;

      const response = get(c, "http://prometheus:9090/api/v1/targets?state=active");
      const targets = response?.data?.activeTargets;
      if (!targets || targets.length !== expected.length || targets.some((x) => x.health !== "up"))
        return;
      if (
        !expected.every(
          (e) =>
            targets.filter((t) => t.labels.job === e.job && t.labels.instance === e.instance)
              .length === 1,
        )
      )
        return;
      assert.equal(new Set(targets.map((x) => x.labels.instance)).size, targets.length);

      return { jobs: expected.map((x) => x.job).sort(), api };
    },
    65,
    2500,
  );
}

export async function independentSeries(c, api) {
  const addresses = api.map((x) => x.instance).sort();

  assert.equal(addresses.length, 2);
  const totals = await until(
    "По два измерения гистограммы у обеих реплик",
    () => {
      const samples = query(c, 'sum by (instance)(rate(tf_http_seconds_count{job="api"}[1m]))');
      if (
        !samples ||
        samples
          .map((s) => s.metric.instance)
          .sort()
          .join() !== addresses.join()
      )
        return;
      if (samples.some((s) => !(Number(s.value[1]) > 0))) return;

      const distribution = query(
        c,
        'histogram_quantile(0.95,sum by (le)(rate(tf_http_seconds_bucket{job="api"}[1m])))',
      );
      const count = query(
        c,
        'sum(tf_http_seconds_count{job="api"}) == sum(tf_http_seconds_bucket{job="api",le="+Inf"})',
      );
      if (
        count?.length !== 1 ||
        distribution?.length !== 1 ||
        !Number.isFinite(Number(distribution[0].value[1]))
      )
        return;

      return {
        instances: samples.length,
        requests: Number(count[0].value[1]),
        p95Seconds: Number(distribution[0].value[1]),
      };
    },
    60,
    2500,
  );

  console.log(JSON.stringify({ apiHistogram: totals }));
  console.log("TF-CHECK deploy/tests/network.mjs#independentSeries");
}

export async function telemetry(c) {
  const { jobs: scrape } = await targetsForPods(c);
  const clean = await until(
    "метрика последней сверки",
    () => {
      const result = get(
        c,
        "http://prometheus:9090/api/v1/query?query=tf_reconciled_clean_timestamp_seconds",
      );

      return result?.data.result.find((x) => x.metric.job === "worker" && Number(x.value[1]) > 0);
    },
    42,
    3000,
  );

  await until(
    "Чтение очереди основным worker",
    () =>
      query(c, 'tf_task_success{job="worker",operation="outbox.stats",action="read"} == 1')?.length,
    35,
    3000,
  );

  if (c.s.profile === "full") {
    const readers = ["analytics-consumer", "notifications-delivery", "search-indexer"];

    for (const metric of [
      "tf_consumer_joined == 1",
      "tf_consumer_lag_records == 0",
      'tf_task_success{action="read"} == 1',
      'tf_task_success{action="write"} == 1',
      'tf_task_success{action="commit"} == 1',
      'time() - tf_task_timestamp_seconds{action="lag"} < 35',
    ]) {
      await until(
        "Потребители: " + metric,
        () => {
          const samples = query(c, metric);

          return samples && readers.every((job) => samples.some((s) => s.metric.job === job));
        },
        55,
        3000,
      );
    }

    const batches = await until(
      "Время подтверждённых вставок ClickHouse",
      () => {
        const samples = query(c, 'tf_analytics_insert_seconds_bucket{job="analytics-consumer"}');
        if (!samples) return;

        const total = samples.find((s) => s.metric.le === "+Inf");
        const count = Number(total?.value[1]);
        if (!(count > 0)) return;

        const upper = Math.min(
          ...samples
            .filter(
              (s) => s.metric.instance === total.metric.instance && Number(s.value[1]) === count,
            )
            .map((s) => Number(s.metric.le)),
        );

        return {
          insertBatches: count,
          maxInsertUpperSeconds: Number.isFinite(upper) ? upper : null,
        };
      },
      55,
      3000,
    );

    console.log(JSON.stringify(batches));
  }

  const traces = await until(
    "трассировки в Jaeger",
    () => {
      const data = get(c, "http://jaeger:16686/api/services")?.data;

      return data?.some((x) => x.includes("api")) && data;
    },
    45,
    3500,
  );
  const health = get(c, "http://127.0.0.1:3000/api/health");

  assert.equal(health?.database, "ok");
  console.log(
    JSON.stringify({
      scrape,
      grafana: health.database,
      traceServices: traces.length,
      cleanAt: clean.value[1],
    }),
  );
  console.log("TF-CHECK deploy/tests/network.mjs#telemetry");
}
