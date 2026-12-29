const { execFileSync, spawnSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { resolve } = require("node:path");
const { cli } = require("./apps.cjs");
const assert = require("node:assert/strict");

const root = resolve(__dirname, "../..");

const run = randomBytes(8).toString("hex");
const secret = randomBytes(24).toString("hex");
const containers = [];
const base = { PATH: process.env.PATH, HOME: process.env.HOME };

function docker(...args) {
  return execFileSync("docker", args, {
    env: { ...base, POSTGRES_PASSWORD: secret, REDIS_PASSWORD: secret },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
}

function start(port, health, ...args) {
  const id = docker(
    "run",
    ...(port === 6379 ? [] : ["--rm"]),
    "-d",
    "--label",
    `tradeflow.test=${run}`,
    "-p",
    `127.0.0.1::${port}`,
    "--health-cmd",
    health,
    "--health-interval",
    "1s",
    "--health-retries",
    "30",
    ...args,
  );

  containers.push(id);

  return mappedPort(id, port);
}

function mappedPort(id, port) {
  const address = docker("port", id, `${port}/tcp`);
  if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error("Unexpected Docker binding");

  return address.split(":")[1];
}

function cleanup() {
  for (const id of containers.splice(0)) {
    try {
      docker("rm", "-fv", id);
    } catch {
      process.exitCode = 1;
    }
  }
}

process.on("exit", cleanup);
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => process.exit(1));

async function main() {
  const entry = cli.resolve("./dist/main.js");
  const missingUrl = spawnSync(process.execPath, [entry, "demo:round"], {
    cwd: root,
    env: {},
    encoding: "utf8",
  });

  assert.equal(missingUrl.status, 1);
  assert.match(missingUrl.stderr, /DATABASE_URL required/);

  if (
    !docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}").startsWith("unix://")
  ) {
    throw new Error("Local Docker socket required");
  }

  const db = `tf_test_${run}`;
  const pg = start(
    5432,
    `pg_isready -h 127.0.0.1 -U runner -d ${db}`,
    "--tmpfs",
    "/var/lib/postgresql",
    "-e",
    `POSTGRES_DB=${db}`,
    "-e",
    "POSTGRES_USER=runner",
    "-e",
    "POSTGRES_PASSWORD",
    "postgres:18",
  );
  const redis = start(
    6379,
    'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli ping | grep -q PONG',
    "-e",
    "REDIS_PASSWORD",
    "redis:8-alpine",
    "sh",
    "-c",
    'exec redis-server --save "" --appendonly no --requirepass "$REDIS_PASSWORD"',
  );
  const until = Date.now() + 45000;

  while (
    !containers.every((id) => docker("inspect", "-f", "{{.State.Health.Status}}", id) === "healthy")
  ) {
    if (Date.now() >= until) throw new Error("Test infrastructure unavailable");
    await delay(350);
  }

  const env = {
    ...base,
    NODE_ENV: "test",
    TRADEFLOW_MODE: "demo",
    ALLOWED_ORIGINS: "http://127.0.0.1:8080",
    TF_RUN: run,
    TF_SECRET: secret,
    TF_PG_PORT: pg,
    TF_REDIS_PORT: redis,
    TF_REDIS_CONTAINER: containers[1],
    DATABASE_URL: `postgresql://runner:${secret}@127.0.0.1:${pg}/${db}`,
    REDIS_URL: `redis://:${secret}@127.0.0.1:${redis}`,
  };
  const node = (...args) =>
    execFileSync(process.execPath, args, { cwd: root, env, stdio: "inherit" });
  const extension = process.argv.find((v) =>
    [
      "--events",
      "--notifications",
      "--search",
      "--search-baseline",
      "--search-pages",
      "--search-pit",
      "--search-evaluate",
      "--analytics",
      "--analytics-http",
      "--analytics-recovery",
      "--archive",
    ].includes(v),
  );

  if (extension) {
    if (
      ["--analytics-http", "--search", "--search-pages"].includes(extension) &&
      process.env.CHROMIUM_PATH
    )
      env.CHROMIUM_PATH = process.env.CHROMIUM_PATH;
    for (const name of ["RELAY", "OPERATOR", "ANALYTICS", "SEARCH", "NOTIFICATIONS"])
      env[`${name}_DB_PASSWORD`] = randomBytes(24).toString("hex");
    env.NOTIFICATION_TRANSPORT = "kafka";
  }

  node("tests/support/database.cjs");

  const upgrade = ["--analytics-recovery", "--search-pages"].includes(extension);

  if (extension === "--archive" || upgrade) {
    const legacy = { ...env, NOTIFICATION_TRANSPORT: "redis" };
    for (const name of Object.keys(legacy)) if (name.endsWith("_DB_PASSWORD")) delete legacy[name];
    execFileSync(
      process.execPath,
      ["tests/support/legacy-trades.cjs", ...(upgrade ? ["--through-17"] : [])],
      {
        cwd: root,
        env: legacy,
        stdio: "inherit",
      },
    );
  }

  // Эти два сценария сначала подтверждают реальные сообщения на схеме 0017.
  if (!upgrade) {
    node(entry, "db:migrate");
    node(entry, "db:migrate");
  }

  if (process.argv.includes("--migrations")) return;
  if (extension === "--notifications")
    return node("tests/integration/notifications/notifications.test.cjs");
  if (extension === "--analytics") return node("tests/integration/analytics/analytics.test.cjs");
  if (extension === "--analytics-http") return node("tests/integration/analytics/http.test.cjs");
  if (extension === "--analytics-recovery")
    return node("tests/integration/analytics/recovery.test.cjs");
  if (extension === "--search-evaluate")
    return node("tests/integration/search/evaluate.test.cjs", process.argv[3] ?? "original");
  if (extension === "--search-pit") return node("tests/integration/search/pages.test.cjs", "--pit");
  if (extension?.startsWith("--search"))
    return node(`tests/integration/search/${extension.slice(9) || "search"}.test.cjs`);
  if (extension) return node(`tests/integration/events/${extension.slice(2)}.test.cjs`);

  if (process.env.TF_RACE_SEED) {
    if (!/^\d{1,10}$/.test(process.env.TF_RACE_SEED)) throw Error("Invalid TF_RACE_SEED");
    env.TF_RACE_SEED = process.env.TF_RACE_SEED;
  }

  if (process.argv.includes("--race")) return node("tests/integration/auctions/races.test.cjs");
  if (process.argv.includes("--proof")) return node("tests/demo/demo-proof.cjs");
  if (process.argv.includes("--recipients"))
    return node("tests/integration/events/recipients.test.cjs");
  if (process.argv.includes("--facts")) return node("tests/integration/auctions/golden.test.cjs");
  if (process.argv.includes("--schedule"))
    return node("tests/integration/ledger/schedule.test.cjs");
  node("tests/integration/auctions/idempotency.test.cjs");
  // Пароли, cookie и токены передаются по отдельному pipe и не попадают в отчёт.
  const auth = spawnSync(process.execPath, ["tests/integration/contracts/http.test.cjs"], {
    cwd: root,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe", "pipe"],
  });
  const sensitive = auth.output[3].trim().split("\n").filter(Boolean);
  if (sensitive.some((value) => auth.stdout.includes(value) || auth.stderr.includes(value)))
    throw Error("AUTH-04: секрет в логах");
  if (auth.status !== 0 || sensitive.length < 11)
    throw Error(`HTTP checks failed: ${auth.stderr.slice(-1500)}`);
  console.log(
    auth.stdout
      .split("\n")
      .filter((line) => line.startsWith("AUTH-") || line.startsWith("F5:"))
      .join("\n"),
  );
  console.log("AUTH-04: проверены stdout и stderr процесса API");
  node("tests/integration/auctions/golden.test.cjs");
  node("tests/integration/database/migrations.test.cjs");
  const broker = containers[1];

  docker("stop", broker);
  node("tests/integration/failures/publisher-crash.test.cjs", "outage");
  docker("start", broker);
  env.TF_REDIS_PORT = mappedPort(broker, 6379);
  env.REDIS_URL = `redis://:${secret}@127.0.0.1:${env.TF_REDIS_PORT}`;
  node("tests/integration/failures/publisher-crash.test.cjs", "recover");
  node("tests/integration/auctions/races.test.cjs");
  node("tests/integration/failures/transaction-rollback.test.cjs");
  node("tests/integration/events/recipients.test.cjs");
  node("tests/integration/ledger/reconciliation.test.cjs");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
