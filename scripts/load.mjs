import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const profiles = ["hot", "closing", "catalog", "various"];
// Массивы ID исходного измерения B0 в порядке выдачи генератору.
const baseline = {
  catalog: "d86fbc71ad42f679713304e1e9370e57d5f30a44fd084c135ea10322e0098d2c",
  closing: "4e6751a47560645da35ff7bf061c28a7b98be4ced8acf495fab4d2a0a3054271",
  hot: "3640530b2b5253fa574c9d9824ce085f005054b3028a64147e1cae637f25fed8",
  various: "dbb67aa74a79741f9415429bba5c9163a9fbe960fe897f4239cdd587efbcf514",
};
const requested = process.argv.slice(2);

assert(
  requested.every((p) => profiles.includes(p)),
  "Expected hot, closing, catalog or various",
);
const project = `tf_load_${randomBytes(8).toString("hex")}`;
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  PROXY_PORT: String(20000 + (randomBytes(2).readUInt16BE() % 10000)),
  APP_DB_PASSWORD: randomBytes(24).toString("hex"),
  POSTGRES_PASSWORD: randomBytes(24).toString("hex"),
  TEST_DATABASE: `tf_test_${randomBytes(8).toString("hex")}`,
};
const compose = [
  "compose",
  "--env-file",
  "/dev/null",
  "-p",
  project,
  "-f",
  "infra/docker-compose.yml",
  "-f",
  "infra/load.yml",
];

// Никаких учётных данных в аргументах процесса, отчёте k6 и в исключениях.
function docker(args, input, allowFailure = false) {
  const result = spawnSync("docker", args, {
    env,
    input,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["pipe", "pipe", "inherit"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && !allowFailure)
    throw new Error(`docker ${args.at(-1)} failed (${result.status})`);

  return result;
}

const run = (...args) => docker([...compose, ...args]).stdout;

assert(
  docker(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]).stdout.startsWith(
    "unix://",
  ),
);

function timings() {
  const locks = [],
    codes = {};

  for (const line of run("logs", "--no-color", "--no-log-prefix", "api").split("\n")) {
    if (!line.startsWith("{")) continue;

    const { operation, lockMs, code, status } = JSON.parse(line);
    if (!operation?.endsWith("/bids")) continue;
    if (typeof lockMs === "number") locks.push(lockMs);

    const label = code ? `${status} ${code}` : String(status);

    codes[label] = (codes[label] ?? 0) + 1;
  }

  locks.sort((a, b) => a - b);
  const percentile = (p) => locks[Math.ceil(locks.length * p) - 1];

  return {
    codes,
    lockMs: {
      count: locks.length,
      p50: percentile(0.5),
      p95: percentile(0.95),
      p99: percentile(0.99),
    },
  };
}

const once = ["run", "--rm", "-T", "--no-deps"];

function samples(log, label) {
  return log
    .split("\n")
    .filter((line) => line.startsWith(`TF-PROBE ${label} `))
    .map((line) => Number(line.split(" ")[2]));
}

function distribution(values) {
  assert(values.length && values.every(Number.isFinite), "Нет наблюдений");
  values.sort((a, b) => a - b);
  const q = (p) => values[Math.ceil(values.length * p) - 1];

  return { count: values.length, p50: q(0.5), p95: q(0.95), p99: q(0.99) };
}

async function checkReads(profile, { accounts, ids }) {
  if (!["closing", "catalog"].includes(profile)) return;

  const sales = profile === "closing";
  const path = sales ? "/reports/summary" : `/auctions?q=${encodeURIComponent("осциллограф")}`;
  const { org, token } = accounts[0];
  const expected = ids.filter((_, i) => (i + 1) % 1000 === 0);

  for (let i = 0; i < 105; i++) {
    const response = await fetch(`http://127.0.0.1:${env.PROXY_PORT}/api/v1${path}`, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: { Cookie: `tf_demo_session=${token}`, "X-Organization-Id": org },
    });

    assert.equal(response.status, 200);
    const row = await response.json();
    if (sales) {
      assert.deepEqual(row.purchases, { count: 1, sumMinor: "100000" });
      assert.equal(row.winRatePercent, 100);
    } else
      assert.deepEqual(
        row.items.map((a) => a.id),
        expected,
      );
  }
}

function verifyBaseline(profile, result) {
  const { snapshotMs, holdMs, report, state, reader, idsHash } = result;

  assert.equal(idsHash, baseline[profile]);
  assert.equal(state.ok, true);
  assert(Object.values(state.discrepancies).every((n) => n === 0));
  assert(snapshotMs.length && snapshotMs.every(Number.isFinite));
  if (profile !== "catalog") assert.equal(holdMs.count, report.attempts);
  if (profile === "closing" || profile === "catalog") assert.equal(reader.count, 100);
}

const complete = new Set();

try {
  run("build", "api", "worker", "migrate", "web");

  for (const profile of requested.length ? requested : profiles) {
    console.log(`Профиль ${profile}`);
    run(
      "up",
      "--wait",
      "--wait-timeout",
      "120",
      "-d",
      "--scale",
      profile === "closing" ? "worker=2" : "worker=1",
    );
    const fixture = run(...once, "fixture", "seed", profile);
    const input = JSON.parse(fixture);
    const ids = JSON.stringify(input.ids);
    const idsHash = createHash("sha256").update(ids).digest("hex");

    assert.equal(idsHash, baseline[profile]);
    const load = docker([...compose, ...once, "k6"], fixture, true);
    const report = JSON.parse(load.stdout);
    const state = JSON.parse(run(...once, "fixture", "verify", profile));
    const application = profile === "catalog" ? {} : timings();
    const snapshotMs = samples(run("logs", "--no-color", "--no-log-prefix", "worker"), "snapshot");

    await checkReads(profile, input);
    const log = run("logs", "--no-color", "--no-log-prefix", "api");
    const holdMs = profile === "catalog" ? undefined : distribution(samples(log, "run"));
    const reader = ["closing", "catalog"].includes(profile)
      ? distribution(samples(log, profile === "closing" ? "summary" : "listAuctions").slice(-100))
      : undefined;
    const result = { report, state, application, idsHash, holdMs, snapshotMs, reader };

    mkdirSync("artifacts", { recursive: true });
    writeFileSync(`artifacts/${profile}-ids.json`, ids);
    writeFileSync(`artifacts/load-${profile}.json`, JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
    assert.equal(load.status, 0);
    verifyBaseline(profile, result);
    if (profile === "catalog") {
      const { pool, warmupRequests, warmupErrors, byKind, uniqueCards, repeatRate } =
        report.catalog;

      assert.equal(pool, 10000);
      assert.equal(pool, state.auctions);
      assert(report.elapsedMs >= 210000 && warmupRequests > 0);
      assert.equal(warmupErrors, 0);
      let total = 0;

      for (const kind of ["list", "search", "card"]) {
        const { requests, errors, p50, p95, p99 } = byKind[kind];

        assert(requests > 0 && [p50, p95, p99].every(Number.isFinite));
        assert.equal(errors, 0);
        total += requests;
      }

      assert.equal(total, report.attempts);
      assert(uniqueCards > 100 && uniqueCards <= Math.min(pool, byKind.card.requests));
      assert.equal(repeatRate, (byKind.card.requests - uniqueCards) / byKind.card.requests);
    } else assert.equal(report.attempts, { various: 3000, closing: 50, hot: 100 }[profile]);
    assert.equal(report.dropped + report.errors + report.timeouts + report.incomplete, 0);

    if (profile !== "catalog") {
      assert.equal(report.success, state.bids);
      assert.equal(application.lockMs.count, report.attempts);
    }

    run("down", "--volumes");
    complete.add(profile);
  }
} finally {
  run("down", "--volumes", "--rmi", "local");
}

if (complete.size === profiles.length) console.log("TF-CHECK scripts/load.mjs#verifyBaseline");
