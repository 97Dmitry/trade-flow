import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes, randomInt } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { verifyDevSsr } from "../tests/e2e/dev-ssr.mjs";

assert(
  process.argv.slice(2).every((arg) => ["--check", "--devtools"].includes(arg)),
  "pnpm dev [--devtools]",
);
const check = process.argv.includes("--check");
const devtools = process.argv.includes("--devtools");
const id = randomBytes(8).toString("hex");
const name = check ? `tf_test_${id}` : "tradeflow_dev";
const secret = () => randomBytes(24).toString("hex");
const base = { PATH: process.env.PATH, HOME: process.env.HOME, NEXT_TELEMETRY_DISABLED: "1" };
const credentials = {
  ...base,
  DEV_DB: name,
  DEV_DB_PASSWORD: check ? secret() : "dev-local-owner",
  DEV_REDIS_PASSWORD: secret(),
};
const password = check ? secret() : "dev-local-runtime";
const web = check ? randomInt(30000, 35000) : 3000;
const api = String(check ? randomInt(35000, 40000) : 3001);
const tools = devtools
  ? { DEVTOOLS_ENABLED: "true", DEVTOOLS_PORT: String(check ? randomInt(40000, 45000) : 3003) }
  : {};
const origin = `http://127.0.0.1:${web}`;
const command = ["compose", "--env-file", "/dev/null", "-p", name, "-f", "infra/dev.yml"];
const compose = (...args) =>
  execFileSync("docker", [...command, ...args], {
    env: credentials,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();

function port(service, internal) {
  const result = compose("port", service, internal);

  assert.match(result, /^127\.0\.0\.1:\d+$/);

  return result.split(":")[1];
}

const children = [];
const stop = Promise.withResolvers();
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop.resolve());

function watch(cmd, args, env) {
  const child = spawn(cmd, args, { env, stdio: "inherit", detached: true });

  children.push(child);
  child.once("error", stop.reject);
  child.once("exit", (code, signal) =>
    stop.reject(new Error(`${cmd} stopped (${signal ?? code})`)),
  );
}

async function shutdown() {
  const pending = children.filter((c) => c.pid && c.exitCode === null && !c.signalCode);
  const closed = Promise.allSettled(pending.map((c) => once(c, "exit")));
  const signal = (s) =>
    pending.forEach((c) => {
      if (c.exitCode !== null || c.signalCode) return;

      try {
        process.kill(-c.pid, s);
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    });

  signal("SIGTERM");
  await Promise.race([closed, delay(8000, undefined, { ref: false })]);
  signal("SIGKILL");
  await closed;
}

async function waitForApi(baseURL) {
  const until = Date.now() + 60000;

  for (;;) {
    try {
      const response = await fetch(`${baseURL}/api/v1/health/ready`, {
        signal: AbortSignal.timeout(6000),
        headers: { connection: "close" },
      });
      if (response.ok && (await response.json()).redis === "connected") break;
    } catch {
      /* Процессы ещё стартуют. */
    }

    if (Date.now() > until) throw new Error("Dev API not ready");
    await delay(500, undefined, { ref: false });
  }
}

// Проверка маршрутизации через dev-сервер использует собственную временную БД.
async function verify(runtime) {
  await waitForApi(origin);
  // Создание двух наборов данных синхронно блокирует event loop дольше keep-alive.
  const login = await fetch(`${origin}/login`, { headers: { connection: "close" } });

  assert.equal(login.status, 200);
  await login.arrayBuffer();
  const { io } = createRequire(new URL("../apps/web/package.json", import.meta.url))(
    "socket.io-client",
  );
  const socket = io(origin, {
    extraHeaders: { Origin: origin },
    transports: ["websocket"],
    reconnection: false,
    timeout: 6000,
  });

  try {
    const [error] = await once(socket, "connect_error", { signal: AbortSignal.timeout(8000) });

    assert.equal(error.message, "UNAUTHENTICATED");
  } finally {
    socket.close();
  }

  const demo = (command) =>
    JSON.parse(
      execFileSync(process.execPath, [cli, command], {
        env: { ...runtime, NODE_ENV: "test" },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
      }),
    );

  await verifyDevSsr(origin, demo("demo:round"), demo("demo:catalog"));
  console.log("Dev: SSR каталога и карточки, HTTP, Redis, PostgreSQL и защита WebSocket работают");

  if (devtools) {
    const { verifyBots } = await import("../tests/e2e/devtools.mjs");

    await verifyBots(origin, demo("demo:round"));
    assert.equal(demo("ledger:check").ok, true);
    console.log("DevTools: финансовый журнал проверен");
  }
}

const localDocker = execFileSync(
  "docker",
  ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
  { env: base, encoding: "utf8" },
);

assert(localDocker.startsWith("unix://"), "Local Docker socket required");
const cli = "apps/cli/dist/main.js";

execFileSync("pnpm", ["build:server"], {
  env: { ...base, NX_DAEMON: "false", NX_NO_CLOUD: "true" },
  stdio: "inherit",
});

try {
  compose("up", "--wait", "-d");
  const pgPort = port("postgres", "5432"),
    redisPort = port("redis", "6379");
  const db = `127.0.0.1:${pgPort}/${name}`;
  const mode = { ...base, NODE_ENV: "development", TRADEFLOW_MODE: "demo" };

  execFileSync(process.execPath, [cli, "db:migrate"], {
    env: {
      ...mode,
      DATABASE_URL: `postgresql://tradeflow:${credentials.DEV_DB_PASSWORD}@${db}`,
      APP_DB_PASSWORD: password,
    },
    stdio: "inherit",
  });
  const runtime = {
    ...mode,
    API_PORT: api,
    ALLOWED_ORIGINS: origin,
    DATABASE_URL: `postgresql://tradeflow_app:${password}@${db}`,
    REDIS_URL: `redis://:${credentials.DEV_REDIS_PASSWORD}@127.0.0.1:${redisPort}`,
  };

  console.log(
    `TradeFlow ${origin} · API 127.0.0.1:${api} · PostgreSQL 127.0.0.1:${pgPort} · Redis 127.0.0.1:${redisPort}`,
  );

  // В одноразовой проверке используем ровно результат сборки Nx, без повторной записи dist.
  if (!check) {
    const projects = [
      "libs/contracts/tsconfig.build.json",
      ...globSync("libs/backend/*/tsconfig.json"),
      "apps/api",
      "apps/worker",
      "apps/cli",
    ];

    watch(
      "pnpm",
      ["exec", "tsc", "--build", ...projects, "--watch", "--preserveWatchOutput"],
      base,
    );
  }

  for (const app of ["api", "worker"]) {
    const flags = check ? [] : ["--watch", "--watch-preserve-output"];

    watch(process.execPath, [...flags, `apps/${app}/dist/main.js`], runtime);
  }

  if (devtools) {
    watch(process.execPath, [cli, "devtools"], {
      ...runtime,
      ...tools,
      NODE_ENV: check ? "test" : "development",
    });
  }

  const apiOrigin = `http://127.0.0.1:${api}`;

  if (await Promise.race([stop.promise, waitForApi(apiOrigin).then(() => true)])) {
    watch("pnpm", ["--dir", "apps/web", "dev", "--hostname", "127.0.0.1", "--port", String(web)], {
      ...mode,
      ...tools,
      API_BASE_URL: apiOrigin,
      API_PORT: api,
    });
    await (check ? Promise.race([stop.promise, verify(runtime)]) : stop.promise);
  }
} finally {
  try {
    await shutdown();
  } finally {
    compose("down", ...(check ? ["--volumes"] : []));
  }
}
