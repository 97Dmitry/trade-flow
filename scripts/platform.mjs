import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { plan, requireChecks, profiles, versions } from "./lib/platform.mjs";
import { version } from "./lib/docs-version.mjs";
import { passRecord } from "./lib/docs-evidence.mjs";

const help = `pnpm platform:check --through ${versions.join("|")}
pnpm platform:smoke [--profile ${[...profiles.keys()].join("|")}]
Нужны Node 26, pnpm, Docker, Chromium и Go с поддержкой race для проверок графа.
Этап 0 включает четыре профиля k6 (отдельно: pnpm test:load). Без параллельных сборок.
3.0 добавляет Kafka в одноразовом Docker и проверки схем в Go, включая -race.
3.1 проверяет отчёты, браузер и перестройку новой базы ClickHouse при работающей старой.
3.2 добавляет OpenSearch с TLS, PIT, проверку деградации и замер на фиксированном корпусе.
4.0 проверяет Helm, отдельный стенд Argo CD и все профили kind. Требуются kind, kubectl и Helm в PATH,
Docker с cgroup v2 и минимум 58 ГиБ свободного диска для full с наблюдаемостью.`;
const args = process.argv.slice(2);

if (args.includes("--help")) {
  console.log(help);
  process.exit(0);
}

const smoke = args[0] === "--smoke";
const through = args[1];
const profile = args[2] ?? "core";

if (
  smoke
    ? !(
        args.length === 1 ||
        (args.length === 3 && through === "--profile" && profiles.has(profile))
      )
    : !(args.length === 2 && args[0] === "--through" && versions.includes(through))
) {
  console.error("blocked: неверная версия, профиль или аргументы\n" + help);
  process.exit(2);
}

const commands = smoke ? [profiles.get(profile)] : plan(through);
const checks = smoke ? new Map() : requireChecks(through, commands);
const revision = version();
const env = {
  ...process.env,
  CI: "true",
  NX_NO_CLOUD: "true",
  NX_DAEMON: "false",
  NX_SKIP_NX_CACHE: "true",
  NEXT_TELEMETRY_DISABLED: "1",
};

delete env.DATABASE_URL;
delete env.REDIS_URL;
const label = process.env.TF_ENVIRONMENT || "локальные изолированные стенды";
const results = [];
const target = `artifacts/platform-${smoke ? profile : through}.json`;

mkdirSync("artifacts", { recursive: true });

for (const script of commands) {
  const step = { script, started: new Date().toISOString(), status: "blocked" };

  results.push(step);
  console.log(`\n→ pnpm ${script}`);

  try {
    assert.equal(version(), revision, "Изменение исходников между проверками");
    const run = spawnSync(
      process.execPath,
      ["scripts/evidence.mjs", label, "pnpm", ...script.split(" ")],
      { env, stdio: "inherit" },
    );

    step.code = run.status;
    if (run.error) throw run.error;
    step.status = "fail";
    assert.equal(run.status, 0, run.signal || script);
    const ids = checks.get(script);

    if (ids) {
      const path = `artifacts/evidence/${revision.slice(7)}.jsonl`;
      const fact = JSON.parse(readFileSync(path, "utf8").trimEnd().split("\n").at(-1));

      assert(fact.started >= step.started);
      passRecord(fact, revision, `pnpm ${script}`, [...ids]);
      step.requirements = [...ids];
    }

    step.status = "pass";
  } catch (error) {
    console.error(`${step.status}: ${script}: ${error.message}`);
    process.exitCode = 1;
    break;
  } finally {
    step.ended = new Date().toISOString();
    writeFileSync(
      target,
      JSON.stringify({ revision, scope: smoke ? profile : through, results }, null, 2),
    );
  }
}

if (!process.exitCode) console.log(`pass: ${commands.length} проверок, ${target}`);
