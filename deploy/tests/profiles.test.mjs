import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keys, extensionRoles } from "../scripts/secrets.mjs";
import { documents, render } from "../scripts/render.mjs";
import { targets } from "../scripts/images.mjs";

test("KUBE-10: полномочия разделены по процессам и профилям", () => {
  const dir = mkdtempSync(join(tmpdir(), "tf-keys-"));

  try {
    const k = keys({ dir, s: {} });

    for (const profile of ["events", "analytics", "search", "full"]) {
      const r = { migrate: {}, api: { REDIS_URL: "unused" } };

      extensionRoles(r, k, profile);
      assert(!Object.hasOwn(r.kafka, "DATABASE_URL"));
      assert(!Object.values(r.kafka).some((v) => v.includes("${")));
      assert(!("KAFKA_PASSWORD" in r.api));
      assert.equal(r.topics.KAFKA_USERNAME, "ddl");
      assert.equal(r.relay.KAFKA_USERNAME, "relay");
      assert.deepEqual(Object.keys(r.inspector).sort(), [
        "KAFKA_BROKERS",
        "KAFKA_PASSWORD",
        "KAFKA_USERNAME",
      ]);
      assert.equal(r.inspector.KAFKA_USERNAME, "inspector");
      assert(!Object.values(r.inspector).includes(k.relayKafka));
      assert.equal(r["notifications-delivery"].KAFKA_USERNAME, "notifications");

      for (const name of ["analytics", "search"]) {
        const enabled = profile === name || profile === "full";

        assert.equal(!!r["events-" + name], enabled);
        assert.equal(targets(profile).includes(name + "-verify"), enabled);
        if (!enabled) continue;

        const reader = r[name === "analytics" ? "analytics-api" : "search"];
        const writer = r[name === "analytics" ? "analytics-consumer" : "search-indexer"];

        assert(
          !Object.keys({ ...reader, ...writer }).some(
            (key) => key.includes("DATABASE_URL") || key === "OPERATOR_DATABASE_URL",
          ),
        );
        assert(!Object.hasOwn(reader, "KAFKA_PASSWORD"));
        assert.ok(!Object.values(reader).includes(writer.KAFKA_PASSWORD));
        assert.ok(!Object.values(reader).includes(k.chAdmin));
        assert.ok(!Object.values(writer).includes(k.osAdmin + "!Aa7"));
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("KUBE-10: потребители проекций стартуют после импорта", () => {
  for (const projectionReady of [false, true]) {
    const docs = documents(render("tradeflow", { profile: "full", projectionReady }));

    for (const name of [
      "analytics-consumer",
      "search-indexer",
      "notifications-delivery",
      "relay",
    ]) {
      const deployment = docs.find((d) => d.kind === "Deployment" && d.metadata.name === name);

      assert.equal(
        deployment.spec.replicas,
        projectionReady || ["notifications-delivery", "relay"].includes(name) ? 1 : 0,
      );
    }
  }
});

test("KUBE-10: Prometheus читает обе службы аналитики только в профиле с наблюдаемостью", () => {
  for (const observability of [false, true]) {
    const all = documents(render("tradeflow", { profile: "full", observability }));

    for (const name of ["analytics-api", "analytics-consumer"]) {
      assert.equal(
        all.some((d) => d.kind === "Service" && d.metadata.name === `metrics-pods-${name}`),
        observability,
      );
    }

    const policy = all.find(
      (d) => d.kind === "NetworkPolicy" && d.metadata.name === "to-analytics-api-8090",
    );
    const clients = policy.spec.podSelector.matchExpressions[0].values;

    assert.deepEqual(clients.sort(), observability ? ["api", "prometheus"] : ["api"]);
  }
});

test("KUBE-05: адрес каждой реплики открывается через DNS без прав Kubernetes API", () => {
  for (const profile of ["core", "full"]) {
    const docs = documents(render("tradeflow", { profile, observability: true }));
    const cm = docs.find((d) => d.kind === "ConfigMap" && d.metadata.name === "telemetry");
    const jobs = documents(cm.data["prometheus.yml"])[0].scrape_configs;
    const expected = docs.filter(
      (d) =>
        d.kind === "Deployment" &&
        d.metadata.labels?.["tradeflow.local/tier"] === "application" &&
        d.metadata.name !== "web",
    );

    assert(expected.length >= 2);
    assert.deepEqual(
      jobs.map((x) => x.job_name).sort(),
      expected.map((x) => x.metadata.name).sort(),
    );

    for (const job of jobs) {
      const name = job.job_name;

      assert.equal(job.static_configs, undefined);
      assert.equal(job.dns_sd_configs.length, 1);
      const [dns] = job.dns_sd_configs;

      assert.equal(dns.type, "A");
      assert.equal(
        dns.port,
        { api: 3001, "analytics-api": 8090, "analytics-consumer": 9320 }[name] ?? 9091,
      );
      const service = docs.find(
        (d) => d.kind === "Service" && d.metadata.name === `metrics-pods-${name}`,
      );

      assert.equal(service.spec.clusterIP, "None");
      assert.equal(service.spec.selector.app, name);
      assert.equal(service.spec.ports[0].port, dns.port);
      assert.deepEqual(dns.names, [`${service.metadata.name}.tf-render.svc.cluster.local.`]);
      assert.equal(job.metrics_path, name === "api" ? "/api/v1/metrics" : "/metrics");
      assert.equal(
        job.authorization?.credentials_file,
        name.startsWith("analytics-") ? undefined : "/auth/token",
      );
    }
  }
});
