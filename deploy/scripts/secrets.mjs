import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { parse } from "yaml";
import { initialize } from "../../scripts/lib/search-node.mjs";
import { random, save, text } from "./local.mjs";

export function keys(c) {
  const path = join(c.dir, "credentials.json");

  if (!existsSync(path)) {
    assert(!c.s.provisioned, "Ключи стенда утрачены. Автоматическая замена запрещена");
    const fields = [
      "owner",
      "app",
      "redis",
      "metrics",
      "grafana",
      "analyticsApi",
      "searchApi",
      "cursor",
      "analyticsControl",
      "searchControl",
      "searchStatus",
      "osAdmin",
      "osReader",
      "osWriter",
      "chAdmin",
      "chReader",
      "chWriter",
      "kafkaCluster",
      "relayDb",
      "operatorDb",
      "searchDb",
      "analyticsDb",
      "notificationsDb",
      ...[
        "broker",
        "ddl",
        "relay",
        "notifications",
        "analytics",
        "search",
        "operator",
        "inspector",
      ].map((k) => k + "Kafka"),
    ];

    save(path, Object.fromEntries(fields.map((k) => [k, random()])));
  }

  const stat = lstatSync(path);

  assert(stat.isFile() && stat.uid === process.getuid() && !(stat.mode & 0o077));
  const result = JSON.parse(text(path));

  assert(Object.values(result).every((s) => /^[0-9a-f]{48}$/.test(s)));

  return result;
}

export function secret(c, role, values) {
  const data = {};

  for (const [key, value] of Object.entries(values)) {
    assert(typeof value === "string" && value, "Не определён параметр " + key);
    data[key] = Buffer.from(value).toString("base64");
  }

  c.apply(
    {
      apiVersion: "v1",
      kind: "Secret",
      type: "Opaque",
      metadata: { name: "tf-" + role, labels: { "tradeflow.local/id": c.s.id } },
      data,
    },
    { quiet: true },
  );
}

export function dbUrl(role, password, db = "tradeflow") {
  assert(/^(tradeflow|tf_copy_[a-f0-9]{12})$/.test(db));

  return `postgresql://${role}:${password}@postgres:5432/${db}`;
}

function broker(k) {
  const vars = {
    TF_CLUSTER_ID: Buffer.from(k.kafkaCluster, "hex").subarray(0, 16).toString("base64url"),
    TF_RF: "1",
    TF_ISR: "1",
  };

  for (const [key, value] of Object.entries(k)) {
    if (key.endsWith("Kafka")) vars["TF_" + key.slice(0, -5).toUpperCase() + "_PASSWORD"] = value;
  }

  const env = parse(text("infra/kafka/cluster.yml")).services.kafka.environment;

  for (const [key, template] of Object.entries(env)) {
    env[key] = String(template).replace(/\$\{(TF_[A-Z_]+):(?:\?|-1)\}/g, (_, name) => {
      assert(vars[name], `Отсутствует ${name}`);

      return vars[name];
    });
    assert(!env[key].includes("${"), "Неизвестная подстановка Kafka");
  }

  return env;
}

export function extensionRoles(roles, k, profile) {
  assert(["events", "analytics", "search", "full"].includes(profile));
  const db = (name) => dbUrl("tf_" + name, k[name + "Db"]);
  const client = (name) => ({ KAFKA_USERNAME: name, KAFKA_PASSWORD: k[name + "Kafka"] });
  const brokers = { KAFKA_BROKERS: "kafka:9092" };
  const metrics = { METRICS_TOKEN: k.metrics };

  for (const name of ["relay", "operator", "notifications", "search", "analytics"]) {
    roles.migrate[name.toUpperCase() + "_DB_PASSWORD"] = k[name + "Db"];
  }

  roles.kafka = broker(k);
  roles.inspector = { ...client("inspector"), ...brokers };
  roles.topics = { ...client("ddl"), ...brokers, TF_RF: "1" };
  roles.relay = { RELAY_DATABASE_URL: db("relay"), ...client("relay"), ...metrics };
  roles["notifications-delivery"] = {
    DELIVERY_DATABASE_URL: db("notifications"),
    REDIS_URL: roles.api.REDIS_URL,
    ...client("notifications"),
    ...metrics,
  };

  for (const name of ["analytics", "search"]) {
    if (profile !== name && profile !== "full") continue;

    const prefix = name.toUpperCase();

    roles.relay[prefix + "_CONTROL_DB"] = db(name);
    roles.relay[prefix + "_CONTROL_KEY"] = k[name + "Control"];
    roles.relay[prefix + "_KAFKA_PASSWORD"] = k[name + "Kafka"];
    roles["events-" + name] = {
      OPERATOR_DATABASE_URL: db("operator"),
      ...brokers,
      ...client(name),
    };
  }

  if (roles["events-analytics"]) {
    const ch = { CH_ADDR: "clickhouse:9000", CH_GENERATION: "g0001" };
    const writer = { CH_USER: "writer", CH_PASSWORD: k.chWriter };

    roles.clickhouse = {
      CLICKHOUSE_USER: "ddl",
      CLICKHOUSE_PASSWORD: k.chAdmin,
      CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT: "1",
    };
    roles["analytics-migrate"] = {
      ...ch,
      CH_USER: "ddl",
      CH_PASSWORD: k.chAdmin,
      CH_WRITER_PASSWORD: k.chWriter,
      CH_READER_PASSWORD: k.chReader,
    };
    roles["analytics-import"] = { ...ch, ...writer };
    roles["analytics-verify"] = { ...roles["events-analytics"], CH_PASSWORD: k.chReader };
    roles["analytics-consumer"] = {
      ...writer,
      PROJECTION_KEY: k.analyticsControl,
      KAFKA_PASSWORD: k.analyticsKafka,
      ...metrics,
    };
    roles["analytics-api"] = {
      CH_USER: "reader",
      CH_PASSWORD: k.chReader,
      PROJECTION_KEY: k.analyticsControl,
      ANALYTICS_KEY: k.analyticsApi,
      ...metrics,
    };
    roles.api.ANALYTICS_KEY = k.analyticsApi;
  }

  if (roles["events-search"]) {
    const node = {
      SEARCH_NODE: "https://opensearch:9200",
      SEARCH_CA: "/tls/ca.pem",
      SEARCH_GENERATION: "g0001",
    };
    const admin = { ...node, SEARCH_USER: "tf_provision", SEARCH_PASSWORD: k.osAdmin + "!Aa7" };
    const writer = { SEARCH_USER: "tf_writer_g0001", SEARCH_PASSWORD: k.osWriter + "!Aa7" };
    const reader = { SEARCH_USER: "tf_reader", SEARCH_PASSWORD: k.osReader + "!Aa7" };

    roles.opensearch = {
      DISABLE_INSTALL_DEMO_CONFIG: "true",
      OPENSEARCH_JAVA_OPTS: "-Xms768m -Xmx768m",
    };
    roles["search-migrate"] = {
      ...admin,
      SEARCH_WRITER_PASSWORD: writer.SEARCH_PASSWORD,
      SEARCH_READER_PASSWORD: reader.SEARCH_PASSWORD,
    };
    roles["search-import"] = { ...node, ...writer };
    roles["search-verify"] = { ...roles["events-search"], ...admin };
    roles["search-indexer"] = {
      ...writer,
      PROJECTION_KEY: k.searchControl,
      ...client("search"),
      ...metrics,
    };
    roles.search = {
      ...reader,
      SEARCH_API_KEY: k.searchApi,
      SEARCH_STATUS_KEY: k.searchStatus,
      ...metrics,
    };
    roles.relay.SEARCH_STATUS_KEY = k.searchStatus;
    roles.api.SEARCH_API_KEY = k.searchApi;
    roles.api.SEARCH_CURSOR_KEY = k.cursor;
  }
}

function searchCertificates(c, roles) {
  const dir = join(c.dir, "pki");

  if (!existsSync(dir)) {
    assert(!c.s.provisioned, "Утрачены сертификаты OpenSearch");
    initialize(dir, roles["search-migrate"].SEARCH_PASSWORD);
  }

  const node = { "internal_users.yml": text(join(dir, "users.yml")) };
  for (const filename of ["ca.pem", "node.pem", "node-key.pem"])
    node[filename] = text(join(dir, filename));
  for (const filename of ["opensearch.yml", "roles_mapping.yml"])
    node[filename] = text("infra/opensearch/" + filename);
  roles["opensearch-config"] = node;
  roles.ca = { "ca.pem": node["ca.pem"] };
}

export function provision(c) {
  c.guard();
  const k = keys(c);
  const demo = { TRADEFLOW_MODE: "demo" };
  const app = { DATABASE_URL: dbUrl("tradeflow_app", k.app) };
  const base = { ...app, REDIS_URL: `redis://:${k.redis}@redis:6379`, METRICS_TOKEN: k.metrics };
  const roles = {
    postgres: { POSTGRES_USER: "tradeflow", POSTGRES_PASSWORD: k.owner, POSTGRES_DB: "tradeflow" },
    "redis-config": {
      "redis.conf": `bind 0.0.0.0\nprotected-mode yes\nrequirepass ${k.redis}\nsave ""\nappendonly no\n`,
    },
    migrate: { ...demo, DATABASE_URL: dbUrl("tradeflow", k.owner), APP_DB_PASSWORD: k.app },
    api: { ...base },
    worker: { ...base },
    ledger: { ...app, ...demo },
    backup: {
      PGHOST: "postgres",
      PGPORT: "5432",
      PGDATABASE: "tradeflow",
      PGUSER: "tradeflow",
      PGPASSWORD: k.owner,
    },
  };

  if (c.s.observability) {
    roles.prometheus = { token: k.metrics };
    roles.grafana = { GF_SECURITY_ADMIN_PASSWORD: k.grafana };
  }

  if (c.s.profile !== "core") extensionRoles(roles, k, c.s.profile);
  if (roles.opensearch) searchCertificates(c, roles);
  for (const [role, env] of Object.entries(roles)) secret(c, role, env);
  c.s.provisioned = true;
  c.persist();
}
