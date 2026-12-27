import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { observer, passRecord } from "./lib/docs-evidence.mjs";
import { version } from "./lib/docs-version.mjs";
import { validateIds } from "./lib/requirements.mjs";

const revision = version();
const file = `artifacts/evidence/${revision.slice(7)}.jsonl`;
const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts;

function git(...args) {
  const result = spawnSync("git", args, { encoding: "utf8" });

  return result.status === 0 ? result.stdout.trim() : null;
}

function checkout() {
  const head = git("rev-parse", "HEAD");
  if (!head || git("rev-parse", "--show-prefix") !== "") return "без Git";

  const changes = git("--no-optional-locks", "status", "--porcelain");
  const state = changes === null ? "статус неизвестен" : changes ? "есть изменения" : "чисто";

  return `${head} (${state})`;
}

function validate(command) {
  if (["pnpm install --frozen-lockfile", "pnpm build --skip-nx-cache"].includes(command)) return;
  assert(/^pnpm [\w:-]+$/.test(command) && Object.hasOwn(scripts, command.slice(5)), command);
}

async function run(label, args) {
  assert(label?.trim() && !/[|\r\n`]/.test(label), "Укажите среду без секретов");
  const command = args.join(" ");

  validate(command);
  assert.deepEqual(args, command.split(" "));
  const checks = observer(command);
  const source = checkout();
  const started = new Date().toISOString();
  const child = spawn("pnpm", args.slice(1), { stdio: ["inherit", "pipe", "inherit"] });
  let error;

  child.on("error", (cause) => {
    error = cause.code;
  });
  const closed = new Promise((resolve) => {
    child.on("close", (code, signal) => resolve({ code, signal }));
  });

  for await (const line of createInterface({ input: child.stdout })) {
    console.log(line);
    checks.accept(line);
  }

  const { code, signal } = await closed;
  const ended = new Date().toISOString();

  assert.equal(version(), revision, "Исходники изменились во время прогона; повторите команду");
  const environment = `${process.platform}/${process.arch} Node ${process.version} ${label}`;
  const fact = {
    revision,
    source,
    started,
    ended,
    command,
    environment,
    code,
    signal,
    error,
    observed: [...checks.observed],
  };

  mkdirSync("artifacts/evidence", { recursive: true });
  appendFileSync(file, `${JSON.stringify(fact)}\n`);
  console.error(`${file}: ${error ?? signal ?? code}`);
  process.exitCode = error || signal ? 1 : (code ?? 1);
}

function report(reviews) {
  const facts = readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const latest = new Map();
  const rows = [];

  for (const fact of facts) {
    const { command, started, ended, source, environment, code, signal, error, observed } = fact;

    assert.equal(fact.revision, revision, "Другая версия исходников");
    validate(command);
    latest.set(command, fact);
    const result = error ?? signal ?? `exit ${code}`;

    rows.push(
      `| ${started} | ${ended} | ${source} | ${environment} | \`${command}\` | ${result} | ${observed.join(" ")} |`,
    );
  }

  const records = [];

  for (const review of reviews) {
    assert(/^[\w:-]+=[^=]+$/.test(review), "Формат: script=ID,ID");
    const [script, list] = review.split("=");
    const command = `pnpm ${script}`;
    const fact = latest.get(command);

    records.push(passRecord(fact, revision, command, validateIds(list.split(","))));
  }

  console.log(`Версия исходников: \`${revision}\`.

| Начало UTC | Конец UTC | HEAD | Среда | Команда | Выход | Проверки в stdout |
| --- | --- | --- | --- | --- | --- | --- |
${rows.join("\n")}`);
  if (records.length) console.log(`\n\`\`\`text\n${records.join("\n")}\n\`\`\``);
}

const [action, ...args] = process.argv.slice(2);
if (action === "--report") report(args);
else await run(action, args);
