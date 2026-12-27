import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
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
      ...["broker", "ddl", "relay", "notifications", "analytics", "search", "operator"].map(
        (k) => k + "Kafka",
      ),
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

  if (c.s.profile !== "core") throw Error("Требуется подготовка подписчиков перед миграцией");
  for (const [role, env] of Object.entries(roles)) secret(c, role, env);
  c.s.provisioned = true;
  c.persist();
}
