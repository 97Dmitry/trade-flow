import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import test from "node:test";

// Синтетическая копия вне Git. Вместо pnpm запускается только локальная заглушка.
function fixture(t) {
  const cwd = mkdtempSync("/tmp/tf-evidence-");

  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  for (const dir of ["scripts/lib", "docs", "apps", "artifacts/evidence"]) {
    mkdirSync(`${cwd}/${dir}`, { recursive: true });
  }

  const write = (path, text) => writeFileSync(`${cwd}/${path}`, text);

  for (const path of [
    "scripts/evidence.mjs",
    "scripts/lib/docs-version.mjs",
    "scripts/lib/docs-evidence.mjs",
    "scripts/lib/requirements.mjs",
  ]) {
    write(path, readFileSync(path));
  }

  write(
    "package.json",
    JSON.stringify({
      scripts: {
        test: "example",
        suite: "example",
        "verify:1m": "example",
        "verify:100m": "example",
      },
    }),
  );
  write("pnpm-lock.yaml", "test");
  write(
    "scripts/lib/docs-registry.mjs",
    `export const registry = [
      ['BID-03', '', '', ['example.cjs', 'main', 'pnpm suite']],
      ['LOT-01', '', '', ['example.cjs', 'skipped', 'pnpm suite']],
      ['LOT-03', '', '', ['example.test.cjs', 'LOT-03: пример', 'pnpm test']],
      ['KUBE-01', '', '', ['example.cjs','main','pnpm verify:1m'],['example.cjs','main','pnpm verify:100m']],
    ];`,
  );
  writeFileSync(
    `${cwd}/pnpm`,
    `#!/bin/sh
echo 'TF-CHECK example.cjs#main'
echo 'LOG LOT-01: пропущен'
echo 'TF-CHECK example.cjs#skipped' >&2
echo 'ok 1 - LOT-03: пример'
echo 'private-output'
if [ "$MODE" = change ]; then echo changed > apps/changed.ts; fi
if [ "$MODE" = fail ]; then exit 7; fi
if [ "$MODE" = error ]; then exit 1; fi
exit 0
`,
    { mode: 0o700 },
  );

  const invoke = (args, mode = "", expected = 0) => {
    const result = spawnSync(process.execPath, ["scripts/evidence.mjs", ...args], {
      cwd,
      encoding: "utf8",
      env: { PATH: cwd, MODE: mode },
    });

    assert.equal(result.status, expected, result.stderr);

    return expected ? result.stderr : result.stdout;
  };

  return { cwd, write, invoke };
}

test("BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон", (t) => {
  const { invoke, write } = fixture(t);

  invoke(["local", "pnpm", "verify:1m"]);
  assert.match(invoke(["--report", "verify:1m=KUBE-01"]), /TF-RUN/);
  assert.match(invoke(["--report", "verify:100m=KUBE-01"], "", 1), /Нет успеха/);
  invoke(["local", "pnpm", "verify:100m"], "error", 1);
  assert.match(invoke(["--report", "verify:100m=KUBE-01"], "", 1), /Нет успеха/);
  assert.match(invoke(["--report", "verify:1m=KUBE-01,KUBE-01"], "", 1), /Duplicate/);
  write("go.sum", "v1");
  invoke(["local", "pnpm", "verify:100m"]);
  write("go.sum", "v2");
  assert.match(invoke(["--report", "verify:100m=KUBE-01"], "", 1), /ENOENT/);
});

test("Для TF-RUN нужны успешная команда, отметка stdout и явная сверка ID", (t) => {
  const { invoke } = fixture(t);

  invoke(["пример", "pnpm", "suite"]);
  const summary = invoke(["--report"]);

  assert.match(summary, /без Git.*pnpm suite.*exit 0.*example\.cjs#main/);
  assert.doesNotMatch(summary, /TF-RUN|private-output|LOT-01|LOT-03/);
  assert.match(invoke(["--report", "suite=LOT-01"], "", 1), /Нет отметки/);
  assert.match(invoke(["--report", "test=LOT-03"], "", 1), /Нет успеха/);
  invoke(["пример", "pnpm", "test"]);
  const report = invoke(["--report", "suite=BID-03", "test=LOT-03"]);

  assert.match(report, /TF-RUN \| sha256:\w{64} \| pnpm suite .* pass \| BID-03/);
  assert.match(report, /pnpm test .* pass \| LOT-03/);
  invoke(["пример", "pnpm", "suite"], "fail", 7);
  assert.match(invoke(["--report", "suite=BID-03"], "", 1), /Нет успеха/);
  assert.match(invoke(["--report"]), /exit 7/);
});

test("Копия без Git: перенос фактов, отчёты, lockfile и новые исходники", (t) => {
  const { cwd, invoke, write } = fixture(t);
  const path = ["--report", "suite=BID-03"];

  invoke(["пример", "pnpm", "suite"]);
  const report = invoke(path);
  for (const page of ["PROGRESS", "PERFORMANCE", "TRACEABILITY"]) write(`docs/${page}.md`, report);
  assert.equal(invoke(path), report);
  const copy = fixture(t);
  const hash = report.match(/sha256:(\w{64})/)[1];
  const file = `artifacts/evidence/${hash}.jsonl`;

  copy.write(file, readFileSync(`${cwd}/${file}`));
  assert.equal(copy.invoke(path), report);
  write("pnpm-lock.yaml", "changed");
  assert.match(invoke(path, "", 1), /ENOENT/);
  write("pnpm-lock.yaml", "test");
  assert.match(invoke(["пример", "pnpm", "suite"], "change", 1), /Исходники изменились/);
  assert.match(invoke(path, "", 1), /ENOENT/);
});
