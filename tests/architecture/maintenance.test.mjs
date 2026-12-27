import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("Oxlint и Oxfmt разделяют импорты, функции, методы и этапы вычисления", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "tf-format-"));

  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "example.ts");
  const input = `import { basename } from 'node:path';
import { cwd } from 'node:process';
export function name() {
  const base = cwd();
  const label = basename(base);
  if (!label) {
    throw Error('missing');
  }
  return label;
}
// Keep this comment with the function.
export function other() {
  return 'other';
}
export class Sample {
  count = 1;
  total = 2;
  first() {}
  second() {}
}
export class DomainFault extends Error {}
export class MissingPrice extends DomainFault {}
export const price = 1;
`;

  writeFileSync(file, input);

  function format() {
    for (const [command, flag] of [
      ["oxlint", "--fix"],
      ["oxfmt", "--write"],
    ]) {
      execFileSync(
        resolve("node_modules/.bin", command),
        ["--config", resolve(`.${command}rc.json`), flag, file],
        { cwd: dir, stdio: "pipe" },
      );
    }

    return readFileSync(file, "utf8");
  }

  const output = format();

  assert.match(output, /from "node:path";\nimport .* from "node:process";\n\nexport function/);
  assert.match(output, /cwd\(\);\n  const label = basename\(base\);\n\n  if/);
  assert.match(output, /Error\("missing"\);\n  }\n\n  return label;/);
  assert.match(output, /}\n\n\/\/ Keep.*\nexport function other/);
  assert.match(output, /count = 1;\n  total = 2;\n\n  first\(\) {}\n\n  second\(\) {}/);
  assert.match(
    output,
    /}\n\nexport class DomainFault.*\n\nexport class MissingPrice.*\n\nexport const/,
  );
  assert.equal(format(), output);
});

test("Проверки и автоисправления охватывают утилиты измерения", () => {
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));

  for (const command of ["lint", "lint:fix", "format", "format:check"]) {
    assert.match(scripts[command], /\bbenchmarks\b/);
  }
});

test("Renovate обрабатывает go.mod аналитики вместе с косвенными зависимостями", () => {
  const config = JSON.parse(readFileSync("renovate.json", "utf8"));
  const rules = config.packageRules.filter(
    (rule) =>
      rule.matchManagers?.includes("gomod") &&
      rule.matchFileNames?.includes("apps/analytics/go.mod"),
  );

  assert(rules.some((rule) => rule.postUpdateOptions?.includes("gomodTidy")));
  assert(rules.some((rule) => rule.matchDepTypes?.includes("indirect") && rule.enabled === true));
  assert.equal(config.automerge, false);
});

test("Проверка зависимостей включает модули Go и сканирует манифесты без сети", () => {
  const scanner = readFileSync("scripts/scan-dependencies.mjs", "utf8");

  assert.match(scanner, /apps\/analytics\/go\.mod/);
  assert.match(scanner, /apps\/analytics\/go\.sum/);
  assert.match(scanner, /github\.com\/twmb\/franz-go/);
  assert.match(scanner, /--download-db-only[\s\S]+--network=none[\s\S]+:\/scan:ro/);
  assert.match(scanner, /--skip-db-update/);
});
