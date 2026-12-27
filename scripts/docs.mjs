import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { checkAnchor, matrix } from "./lib/docs-matrix.mjs";
import { registry, regressions } from "./lib/docs-registry.mjs";
import { version } from "./lib/docs-version.mjs";
import { validateIds } from "./lib/requirements.mjs";

const read = (file) => readFileSync(file, "utf8");
const target = "docs/TRACEABILITY.md";
const revision = version();

if (process.argv.includes("--version")) {
  console.log(revision);
  process.exit(0);
}

if (process.argv[2] === "--record") {
  const [, , , before, command, environment, status, ...ids] = process.argv;

  assert.equal(before, revision, "Source changed during run");
  assert(environment?.trim() && !/[|\n\r]/.test(environment), "Missing or invalid environment");
  assert(
    ["fail", "blocked"].includes(status),
    "Expected fail or blocked; use evidence.mjs --report for pass",
  );
  const available = registry
    .filter(([, , , ...checks]) => checks.some((check) => check[2] === command))
    .map(([id]) => id);

  if (!ids.length) {
    assert(available.length, `Unknown command: ${command}`);
    console.log(`Доступные ID: ${available.join(" ")}`);
  } else {
    for (const id of validateIds(ids))
      assert(available.includes(id), `Unknown check: ${id} ${command}`);
    console.log(["TF-RUN", revision, command, environment, status, ids.join(" ")].join(" | "));
  }

  process.exit(0);
}

function markdown(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) return markdown(file);

    return file.endsWith(".md") ? [file] : [];
  });
}

const output = matrix(read, registry, revision, regressions);
const content = (file) => (resolve(file) === resolve(target) ? output : read(file));

function checkLinks(file) {
  for (const [, href] of content(file).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^https?:\/\//.test(href)) continue;

    const [path, anchor] = href.split("#");
    const dest = path ? resolve(dirname(file), decodeURIComponent(path)) : file;

    assert(dest === resolve(target) || existsSync(dest), `Broken link in ${file}: ${href}`);
    if (anchor) checkAnchor(content(dest), anchor, href);
  }
}

const scenarios = [...markdown("specs"), target];
for (const file of scenarios) checkLinks(file);
const contract = read("libs/contracts/openapi.json");
const operation = JSON.parse(contract).paths["/auctions/{id}/bids"]?.post;

assert.equal(operation?.operationId, "bid", "Missing POST bid operation");
const spec = read("specs/auctions/place-bid/spec.md");
const line = spec.match(/openapi\.json#L(\d+)/)?.[1];

assert(
  contract.split("\n")[Number(line) - 1]?.includes('"operationId": "bid"'),
  "Stale OpenAPI reference",
);

if (process.argv.includes("--write")) writeFileSync(target, output);
assert(read(target) === output, "Матрица устарела: pnpm docs:generate");
const pages = [
  "README.md",
  "AGENTS.md",
  "apps/web/AGENTS.md",
  "deploy/README.md",
  ...markdown("docs").filter((file) => file !== target),
];
for (const file of pages) checkLinks(file);
console.log(
  `Проверено: ${pages.length + scenarios.length} документов, ${registry.length} требований`,
);
