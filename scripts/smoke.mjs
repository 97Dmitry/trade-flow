import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { checkExample } from "./lib/check-example.mjs";
import { binaryCompose, verifyRestore } from "./restore.mjs";

const project = `tf_smoke_${randomBytes(8).toString("hex")}`;
const port = String(20000 + (randomBytes(2).readUInt16BE() % 10000));
const base = `http://127.0.0.1:${port}`;
const observe = process.argv.includes("--observe");
const e2e = process.argv.includes("--e2e");
const restore = !observe && !e2e;
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  PROXY_PORT: port,
  ...(!restore && {
    POSTGRES_PASSWORD: randomBytes(24).toString("hex"),
    METRICS_TOKEN: randomBytes(24).toString("hex"),
    APP_DB_PASSWORD: randomBytes(24).toString("hex"),
  }),
  RESTORE_DB: `tf_test_${randomBytes(8).toString("hex")}`,
  RESTORE_PASSWORD: randomBytes(24).toString("hex"),
  ...(observe
    ? {
        GRAFANA_PORT: String(Number(port) + 10000),
        LOGIN_LIMIT: "17",
        GRAFANA_PASSWORD: randomBytes(24).toString("hex"),
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://jaeger:4318/v1/traces",
      }
    : {}),
};
const runBinary = binaryCompose(
  [
    "compose",
    "--env-file",
    restore ? ".env.example" : "/dev/null",
    "-p",
    project,
    ...(restore
      ? ["-f", "infra/docker-compose.yml", "-f", "infra/restore.yml"]
      : ["-f", "compose.yaml"]),
    ...(observe ? ["--profile", "observability"] : []),
  ],
  env,
);
const compose = (...args) => runBinary(args).toString("utf8");

async function check(path, status, expected) {
  const response = await fetch(base + path, { signal: AbortSignal.timeout(10000) });

  assert.equal(response.status, status, path);
  if (expected) assert.equal((await response.json()).status, expected);
  console.log(path, status);
}

// Невалидная форма проходит через оба ограничителя, не создавая аккаунтов.
async function checkLoginLimit(limit) {
  const post = (action) =>
    fetch(`${base}/api/v1/auth/${action}`, {
      method: "POST",
      headers: { Origin: base, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(5000),
    });

  for (let i = 0; i < limit; i++) {
    const response = await post("login");

    assert.equal(response.status, 400);
    await response.body.cancel();
  }

  // При смене календарной минуты счётчик API сбросится. Прокси ограничивает всплеск независимо.
  const extra = await post("login");

  assert([400, 429].includes(extra.status));
  await extra.body.cancel();
  const rejected = await post("login");

  assert.equal(rejected.status, 429);
  assert.equal(rejected.headers.get("Retry-After"), "60");
  const error = await rejected.json();

  assert.equal(error.code, "RATE_LIMITED");
  assert(error.requestId && error.requestId === rejected.headers.get("X-Request-Id"));
  const register = await post("register");

  assert.equal(register.status, 400);
  await register.body.cancel();
}

const endpoint = execFileSync(
  "docker",
  ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
  { env, encoding: "utf8" },
);

assert.ok(endpoint.startsWith("unix://"), "Local Docker socket required");

if (restore) {
  // Не даём переменным терминала или личному .env замаскировать устаревший пример.
  const config = (file) => {
    const args = ["compose", "--env-file", file, "-p", project, "--profile", "*"];
    const run = binaryCompose(args, { PATH: env.PATH, HOME: env.HOME });

    return run(["config", "--format", "json"]);
  };

  const example = readFileSync(".env.example", "utf8");
  const source = readFileSync("infra/docker-compose.yml", "utf8");
  const count = checkExample(example, source);

  assert(
    config("/dev/null").equals(config(".env.example")),
    "Значения .env.example и настройки Compose по умолчанию разошлись",
  );
  console.log(`.env.example: ${count} параметров Compose и автономных процессов`);
}

try {
  compose("up", "--build", "--wait", "--wait-timeout", "120", "-d");

  for (const service of ["api", "worker"]) {
    compose(
      "exec",
      "-T",
      service,
      "sh",
      "-ec",
      `test "$(id -un)" = node
       test -f apps/${service}/dist/main.js
       test ! -e apps/cli
       test ! -e db
       test ! -e apps/${service}/node_modules/typescript
       test -z "$(find apps/${service}/node_modules -path '*/@tradeflow/*/dist/*' \\( -name cli.js -o -name migrations-runner.js -o -name credit-demo.js -o -name demo-drafts.js \\) -print)"
       cd apps/${service}
       node -e 'for (const name of ["platform","identity","organization","auction","ledger"]) {
         try { require.resolve("@tradeflow/"+name+"/cli"); throw new Error("CLI present: "+name); }
         catch (e) { if (!["ERR_PACKAGE_PATH_NOT_EXPORTED","MODULE_NOT_FOUND"].includes(e.code)) throw e; }
       }'
       test -z "\${APP_DB_PASSWORD+x}\${POSTGRES_PASSWORD+x}"`,
    );
  }

  assert.equal(compose("exec", "-T", "web", "printenv", "API_BASE_URL").trim(), "http://api:3001");
  const limit = env.LOGIN_LIMIT ?? "10";
  const config = compose("exec", "-T", "proxy", "cat", "/etc/nginx/conf.d/default.conf");

  assert(config.includes(`rate=${limit}r/m;`) && config.includes(`burst=${limit} nodelay;`));
  assert(config.includes("$binary_remote_addr:$uri"));
  assert.equal(compose("exec", "-T", "api", "printenv", "LOGIN_LIMIT").trim(), limit);
  console.log(`LOGIN_LIMIT=${limit}: Nginx и API`);
  await check("/", 200);
  await check("/api/v1/health/ready", 200, "ready");
  if (restore) await checkLoginLimit(Number(limit));
  assert.doesNotMatch(compose("run", "--rm", "--no-deps", "migrate"), /Применение миграции/);
  assert.match(compose("run", "--rm", "--no-deps", "tools", "ledger:check"), /"ok":\s*true/);

  if (observe) {
    const { verifyTelemetry } = await import("./observability.mjs");

    await verifyTelemetry(base, compose, env);
  }

  if (restore) verifyRestore(compose, runBinary, env);

  if (e2e) {
    const { exercise } = await import("../tests/e2e/auction-round.mjs");
    const { composeAssets } = await import("../tests/e2e/previous-build.mjs");
    const { verifyDevToolsMode } = await import("../tests/e2e/devtools.mjs");
    const { ownerFixture } = await import("../tests/support/smoke-membership.mjs");
    const { lots } = JSON.parse(compose("run", "--rm", "--no-deps", "tools", "demo:catalog"));
    const round = JSON.parse(compose("run", "--rm", "--no-deps", "tools", "demo:round"));

    await exercise(base, round, compose, lots, ownerFixture(compose, project));
    await composeAssets(base, compose, round);
    const overlay = binaryCompose(
      [
        "compose",
        "--env-file",
        "/dev/null",
        "-p",
        project,
        "-f",
        "infra/docker-compose.yml",
        "-f",
        "infra/devtools.yml",
      ],
      env,
    );

    await verifyDevToolsMode(base, compose, overlay);
    assert.match(compose("run", "--rm", "--no-deps", "tools", "ledger:check"), /"ok":\s*true/);
  }

  compose("stop", "postgres");
  // Покрываем как минимум один цикл фонового опроса с таймаутом соединения.
  await delay(4500);
  await check("/api/v1/health/live", 200, "live");
  await check("/api/v1/health/ready", 503);
  compose("up", "-d", "--wait", "postgres");
  await check("/api/v1/health/ready", 200, "ready");
} catch (error) {
  console.error(compose("logs", "--tail", "12", "migrate", "api", "worker", "web", "proxy"));
  throw error;
} finally {
  compose("--profile", "*", "down", "--volumes", "--rmi", "local");
}
