import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sha, text } from "../scripts/local.mjs";
import { applications, revision } from "../scripts/release.mjs";
import { get } from "./network.mjs";
import { until } from "./support.mjs";

// Один каталог только для шаблонов предыдущей версии и точечных изменений.
// Все операции выполняет штатный Helm того же экземпляра с теми же values.
function variant(c, dir, { legacy, missing = true, duration = 90, interval = 10, grafana }) {
  const chart = "deploy/charts/tradeflow";
  const helpers = "templates/_helpers.tpl";
  const stack = "templates/monitoring/stack.yaml";
  let rules = text(join(chart, helpers));
  let config = text(join(chart, stack));
  if (legacy) config = config.replace(/^ +tradeflow\.local\/prometheus-config:.*\n/m, "");
  if (!missing) rules = rules.replace("if not .paused", "if false");
  if (grafana) config = config.replace("name: Jaeger,", "name: Traces,");
  writeFileSync(
    join(dir, helpers),
    rules
      .replace("for: 90s", `for: ${duration}s`)
      .replace("scrape_interval: 10s", `scrape_interval: ${interval}s`),
  );
  writeFileSync(join(dir, stack), config);
  applications(
    {
      ...c,
      helm(args, options) {
        assert.deepEqual(args.slice(0, 4), ["upgrade", "--install", "tradeflow", chart]);
        args[3] = dir;

        return c.helm(args, options);
      },
    },
    c.s.release,
  );
}

async function loaded(c, image, duration, interval, legacy = false) {
  const data = c.get("configmap", "telemetry").data;
  const checksum = sha(data["prometheus.yml"] + "\n" + data["alerts.yml"]);

  return until(
    "Фактические правила и интервал Prometheus",
    () => {
      const pods = c
        .get("pods", "-l", "app=prometheus")
        .items.filter((p) => !p.metadata.deletionTimestamp);
      if (
        pods.length !== 1 ||
        !pods[0].status.conditions?.some((x) => x.type === "Ready" && x.status === "True")
      )
        return;

      const [pod] = pods;

      assert.equal(pod.spec.containers[0].image, image);
      assert.equal(pod.metadata.annotations["tradeflow.local/discovery"], "pods-v1");
      assert.equal(
        pod.metadata.annotations["tradeflow.local/prometheus-config"],
        legacy ? undefined : checksum,
      );
      const api = "http://prometheus:9090/api/v1/";
      const groups = get(c, api + "rules?type=alert")?.data?.groups;
      const targets = get(c, api + "targets?state=active")?.data?.activeTargets;
      if (
        !groups?.length ||
        !["worker", "api"].every((job) =>
          targets?.some(
            (t) => t.labels.job === job && t.health === "up" && t.scrapeInterval === `${interval}s`,
          ),
        )
      )
        return;

      const rules = groups.flatMap((g) => g.rules);
      const down = rules.find((r) => r.name === "TradeFlowScrapeDown");

      assert.equal(down?.query, "up == 0");
      assert.equal(down.duration, 30);
      const absent = rules.filter((r) => r.name === "TradeFlowRoleMissing");

      assert.deepEqual(absent.map((r) => r.labels.job).sort(), duration ? ["api", "worker"] : []);

      for (const rule of absent) {
        assert.equal(rule.query, `absent(up{job="${rule.labels.job}"})`);
        assert.equal(rule.duration, duration);
      }

      const uid = pod.metadata.uid;

      console.log(JSON.stringify({ prometheus: uid, duration, interval, legacy }));

      return uid;
    },
    90,
    2000,
  );
}

export async function monitoringUpgrade(c) {
  c.guard();
  assert(
    c.s.disposable &&
      c.s.mode === "helm" &&
      c.s.observability &&
      c.s.profile === "core" &&
      !c.s.paused,
  );
  const deployment = c.get("deployment", "prometheus");
  const image = deployment.spec.template.spec.containers[0].image;
  const dir = mkdtempSync(join(c.dir, "monitoring-"));

  try {
    cpSync("deploy/charts/tradeflow", dir, { recursive: true });
    variant(c, dir, { legacy: true, missing: false });
    const old = await loaded(c, image, 0, 10, true);

    // Отрицательный контроль: при старом шаблоне ConfigMap уже обновлён,
    // но через API того же процесса по-прежнему видно только ScrapeDown.
    variant(c, dir, { legacy: true });
    assert(c.get("configmap", "telemetry").data["alerts.yml"].includes("TradeFlowRoleMissing"));
    assert.equal(await loaded(c, image, 0, 10, true), old);

    applications(c, c.s.release);
    const original = revision(c);
    const current = await loaded(c, image, 90, 10);

    assert.notEqual(current, old);
    variant(c, dir, { duration: 95 });
    const alerts = await loaded(c, image, 95, 10);

    assert.notEqual(alerts, current);
    const changed = { duration: 95, interval: 12 };

    variant(c, dir, changed);
    const scrape = await loaded(c, image, 95, 12);

    assert.notEqual(scrape, alerts);
    variant(c, dir, changed);
    assert.equal(await loaded(c, image, 95, 12), scrape);
    variant(c, dir, { ...changed, grafana: true });
    assert(c.get("configmap", "telemetry").data["datasources.yaml"].includes("name: Traces,"));
    assert.equal(await loaded(c, image, 95, 12), scrape);
    assert.equal(revision(c), original + 4);
    c.helm(
      ["rollback", "tradeflow", String(original), "--wait", "--no-hooks", "--timeout", "300s"],
      { timeout: 330000 },
    );
    assert.equal(revision(c), original + 5);
    assert.notEqual(await loaded(c, image, 90, 10), scrape);
    assert.equal(c.get("deployment", "prometheus").metadata.uid, deployment.metadata.uid);
    console.log("TF-CHECK deploy/tests/monitoring.mjs#monitoringUpgrade");
  } finally {
    rmSync(dir, { recursive: true });
  }
}
