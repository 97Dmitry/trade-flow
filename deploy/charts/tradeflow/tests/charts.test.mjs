import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { parseAllDocuments } from "yaml";
import { render, budget, profiles } from "../../../scripts/render.mjs";

function documents(raw) {
  return parseAllDocuments(raw)
    .map((doc) => {
      assert.deepEqual(doc.errors, []);

      return doc.toJS();
    })
    .filter(Boolean);
}

function roleAlerts() {
  for (const profile of profiles)
    for (const [observability, paused] of [
      [true, false],
      [true, true],
      [false, false],
    ]) {
      const opts = { profile, observability, paused };
      const yaml = render("tradeflow", opts);

      assert.equal(yaml, render("tradeflow", opts));
      const items = documents(yaml);
      const config = items.find((r) => r.kind === "ConfigMap" && r.metadata.name === "telemetry");

      if (!observability) {
        assert(!config);
        continue;
      }

      const roles = items
        .filter(
          (r) =>
            r.kind === "Deployment" &&
            r.metadata.labels?.["tradeflow.local/tier"] === "application" &&
            r.metadata.name !== "web",
        )
        .map((r) => r.metadata.name)
        .sort();
      const jobs = documents(config.data["prometheus.yml"])[0].scrape_configs.map(
        (job) => job.job_name,
      );
      const rules = documents(config.data["alerts.yml"])[0].groups.flatMap((g) => g.rules);

      assert.deepEqual(jobs.sort(), roles);
      assert.equal(new Set(jobs).size, jobs.length);
      assert.equal(
        rules.filter(
          (r) => r.alert === "TradeFlowScrapeDown" && r.expr === "up == 0" && r.for === "30s",
        ).length,
        1,
      );
      const missing = rules.filter((r) => r.alert === "TradeFlowRoleMissing");

      assert.deepEqual(
        missing.map((r) => r.expr).sort(),
        paused ? [] : roles.map((role) => `absent(up{job="${role}"})`),
      );
      assert(missing.every((r) => r.for === "90s"));
    }

  console.log("TF-CHECK deploy/charts/tradeflow/tests/charts.test.mjs#roleAlerts");
}

test("KUBE-01: отдельная тревога исчезновения каждой роли профиля", roleAlerts);

function monitoringChecksum() {
  const read = (opts) => {
    const items = documents(render("tradeflow", { observability: true, ...opts }));
    const { data } = items.find((r) => r.kind === "ConfigMap" && r.metadata.name === "telemetry");
    const { annotations } = items.find(
      (r) => r.kind === "Deployment" && r.metadata.name === "prometheus",
    ).spec.template.metadata;

    assert.equal(annotations["tradeflow.local/discovery"], "pods-v1");

    return {
      scrape: data["prometheus.yml"],
      rules: data["alerts.yml"],
      checksum: annotations["tradeflow.local/prometheus-config"],
    };
  };

  const current = read({});
  const scrape = read({ namespace: "tf-alternate" });
  const alerts = read({ paused: true });

  assert.equal(current.rules, scrape.rules);
  assert.notEqual(current.scrape, scrape.scrape);
  assert.equal(current.scrape, alerts.scrape);
  assert.notEqual(current.rules, alerts.rules);
  assert.notEqual(current.checksum, alerts.checksum, "Смена правил должна обновить шаблон Pod");
  assert.notEqual(current.checksum, scrape.checksum, "Смена адресов должна обновить шаблон Pod");
  for (const config of [current, alerts, scrape])
    assert.equal(
      config.checksum,
      createHash("sha256")
        .update(config.scrape + "\n" + config.rules)
        .digest("hex"),
    );
  assert.deepEqual(current, read({}));
  assert.deepEqual(current, read({ tag: "tf-other-release" }));
  console.log("TF-CHECK deploy/charts/tradeflow/tests/charts.test.mjs#monitoringChecksum");
}

test("KUBE-01: контрольная сумма Prometheus зависит только от опроса и правил", monitoringChecksum);

function renderProfiles() {
  for (const chart of ["local-data", "tradeflow"]) {
    execFileSync("helm", ["lint", "--strict", "deploy/charts/" + chart]);

    for (const profile of profiles)
      for (const staging of [false, true]) {
        const opts = { profile, staging, observability: staging };
        const raw = render(chart, opts);

        assert.equal(raw, render(chart, opts));
        const items = documents(raw);
        const unique = new Set(
          items.map(
            (i) =>
              (i.metadata.namespace ? i.metadata.namespace + "/" : "") +
              i.kind +
              ":" +
              i.metadata.name,
          ),
        );

        assert.equal(unique.size, items.length);
        assert(!items.some((i) => i.kind === "Secret"));

        if (chart === "local-data") {
          assert(unique.has("StatefulSet:postgres"));
          assert(unique.has("PersistentVolumeClaim:web-assets"));
          assert.equal(unique.has("StatefulSet:kafka"), profile !== "core");
          assert.equal(
            unique.has("StatefulSet:clickhouse"),
            ["analytics", "full"].includes(profile),
          );
          assert.equal(unique.has("StatefulSet:opensearch"), ["search", "full"].includes(profile));
          continue;
        }

        const deployments = items.filter((i) => i.kind === "Deployment");
        const apps = deployments.filter(
          (i) => i.metadata.labels?.["tradeflow.local/tier"] === "application",
        );

        assert.equal(
          apps.length,
          { core: 3, events: 5, analytics: 7, search: 7, full: 9 }[profile],
        );
        assert.equal(unique.has("Deployment:prometheus"), staging);
        const resources = (role) =>
          deployments.find((d) => d.metadata.name === role).spec.template.spec.containers[0]
            .resources;

        assert.equal(resources("api").requests.memory, "320Mi");
        assert.equal(resources("edge").requests.memory, "224Mi");
        assert.equal(resources("edge").limits.memory, "384Mi");
        if (staging) assert.equal(resources("grafana").requests.memory, "384Mi");
        assert(!items.some((i) => ["PersistentVolumeClaim", "StatefulSet"].includes(i.kind)));
        assert(unique.has("NetworkPolicy:deny-all"));
        const service = items.find(
          (i) => i.kind === "Service" && i.metadata.name === "api" && !i.metadata.namespace,
        );

        assert.equal(service.spec.type ?? "ClusterIP", "ClusterIP");
        assert.deepEqual(service.spec.selector, { app: "api" });
        assert(
          !items.some(
            (i) =>
              i.kind === "Role" &&
              i.rules.some((r) => r.resources.includes("secrets")) &&
              !i.metadata.namespace?.endsWith("-edge"),
          ),
        );
        assert.equal(service.spec.ports[0].port, 3001);
        const path = items
          .find((i) => i.kind === "Ingress")
          .spec.rules[0].http.paths.find((p) => p.path === "/_next/static/");

        assert.deepEqual(path.backend.service, { name: "web", port: { number: 3002 } });
        const web = items.filter((i) => i.kind === "Service" && i.metadata.name === "web");

        assert.equal(web.length, 2);
        for (const target of web) assert(target.spec.ports.some((p) => p.port === 3002));
        const readers = items.find((i) => i.metadata.name === "to-web-3002").spec.podSelector;

        assert.deepEqual(readers.matchExpressions[0].values, ["edge"]);

        for (const app of apps) {
          const role = app.metadata.name;
          const pod = app.spec.template.spec;

          assert.equal(pod.automountServiceAccountToken, false);
          assert(pod.securityContext.runAsNonRoot);
          const c = pod.containers[0];

          assert(
            c.startupProbe && c.livenessProbe && c.readinessProbe && c.resources?.requests?.cpu,
          );
          assert.equal(c.securityContext.allowPrivilegeEscalation, false);
          assert(!c.image.endsWith(":latest"));

          if (role === "web") {
            assert.equal(c.env.find((e) => e.name === "API_BASE_URL").value, "http://api:3001");
            assert(pod.volumes.some((v) => v.persistentVolumeClaim?.claimName === "web-assets"));
            assert(
              c.volumeMounts.some(
                (v) => v.name === "web-assets" && v.readOnly && v.mountPath === "/assets",
              ),
            );
          }

          if (["api", "web"].includes(role)) {
            assert(!Object.hasOwn(app.spec, "replicas"));
            assert(unique.has("HorizontalPodAutoscaler:" + role));
            const hpa = items.find(
              (i) => i.kind === "HorizontalPodAutoscaler" && i.metadata.name === role,
            ).spec;

            assert.deepEqual(
              [hpa.minReplicas, hpa.maxReplicas, hpa.metrics[0].resource.target.averageUtilization],
              staging ? [2, 4, 65] : [1, 2, 65],
            );
            assert.equal(app.spec.strategy.rollingUpdate.maxUnavailable, 0);
            if (staging) assert(unique.has("PodDisruptionBudget:" + role));
          } else assert(!unique.has("HorizontalPodAutoscaler:" + role));
        }

        assert(budget(opts).requests.memoryMiB > 0);
      }
  }

  for (const value of [
    "profile=unknown",
    "apiOrigin=http://localhost:3001",
    "engine=opensearch",
    "polling=true",
    "tag=latest",
    "secretPassword=bad",
    "stage=bad",
  ])
    assert.throws(() => render("tradeflow", { profile: "core" }, ["--set-string", value]));
  console.log("TF-CHECK deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles");
}

test(
  "KUBE-01: одинаковый рендер, отдельные хранилища, права, масштабирование и SSR",
  renderProfiles,
);

// Проверяем только условия запуска. Для приёмки этих сценариев нужны наблюдения в кластере.
function resource(chart, kind, name, paused = false) {
  return documents(render(chart, { profile: "core", paused })).find(
    (item) => item.kind === kind && item.metadata.name === name,
  );
}

function retainedStorage() {
  assert.deepEqual(budget({ profile: "core", paused: true }), budget({ profile: "core" }));
  const current = resource("local-data", "StatefulSet", "postgres");
  const paused = resource("local-data", "StatefulSet", "postgres", true);

  assert.equal(current.spec.replicas, 1);
  assert.equal(paused.spec.replicas, 0);
  assert(current.spec.volumeClaimTemplates.length);
  assert.deepEqual(paused.spec.volumeClaimTemplates, current.spec.volumeClaimTemplates);
  assert.notEqual(paused.spec.persistentVolumeClaimRetentionPolicy?.whenScaled, "Delete");
}

function sameOrigin() {
  const env = (role, name) =>
    resource("tradeflow", "Deployment", role).spec.template.spec.containers[0].env.find(
      (e) => e.name === name,
    )?.value;

  assert.equal(env("web", "API_BASE_URL"), "http://api:3001");
  assert.equal(env("api", "WEBSOCKET_ONLY"), "1");
}

function workerOverlap() {
  const { spec } = resource("tradeflow", "Deployment", "worker");

  assert.deepEqual(spec.strategy.rollingUpdate, { maxUnavailable: 0, maxSurge: 1 });
  assert.equal(spec.template.spec.terminationGracePeriodSeconds, 40);
}

function scaleBounds() {
  for (const role of ["web", "api"]) {
    const { spec } = resource("tradeflow", "HorizontalPodAutoscaler", role);

    assert.equal(spec.scaleTargetRef.name, role);
    assert.equal(spec.minReplicas, 1);
    assert.equal(spec.maxReplicas, 2);
    assert.equal(spec.behavior.scaleDown.stabilizationWindowSeconds, 60);
  }
}

function networkRules() {
  const rule = (name) => resource("tradeflow", "NetworkPolicy", name).spec;

  assert.deepEqual(rule("deny-all"), { podSelector: {}, policyTypes: ["Ingress", "Egress"] });
  const postgres = rule("to-postgres-5432");
  const clients = postgres.podSelector.matchExpressions[0].values;

  assert(clients.includes("api") && !clients.includes("web"));
  assert.equal(postgres.egress[0].ports[0].port, 5432);
  assert.equal(postgres.egress[0].to[0].podSelector.matchLabels.app, "postgres");
}

function migrationHook() {
  const job = resource("tradeflow", "Job", "schema-migrate");

  assert.equal(job.metadata.annotations["helm.sh/hook"], "pre-install,pre-upgrade");
  assert.equal(job.spec.backoffLimit, 0);
  assert.equal(resource("tradeflow", "Job", "schema-migrate", true), undefined);
}

test("KUBE-02: шаблон сохраняет PVC при остановке", retainedStorage);
test("KUBE-03: адрес SSR и транспорт API в манифестах", sameOrigin);
test("KUBE-04: конфигурация перекрытия реплик worker", workerOverlap);
test("KUBE-05: границы масштабирования в HPA", scaleBounds);
test("KUBE-06: правило доступа к PostgreSQL в манифестах", networkRules);
test("KUBE-08: миграция до выпуска без автоматического повтора", migrationHook);
