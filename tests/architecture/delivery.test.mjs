import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("Компиляция Go без сети сохраняет зависимости после очистки временного кеша BuildKit", () => {
  const file = readFileSync("infra/analytics.Dockerfile", "utf8").replace(/\\\n\s*/g, " ");

  assert.match(file, /COPY go\.mod go\.sum \.\/\nRUN go mod download\nCOPY \. \./);
  assert.doesNotMatch(file, /--mount=[^\s]*target=\/go\/pkg\/mod/);
  assert.match(file, /RUN --network=none .*GOPROXY=off go build -mod=readonly/);
});

test("Проверка Helm входит в обычный CI, отдельный запуск проверяет развёртывание", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const verify = workflow.split("\n  verify:")[1].split(/\n  [\w-]+:/)[0];

  assert.match(verify, /node deploy\/scripts\/ci-tools.mjs helm[\s\S]+run: pnpm k8s:check\n/);
  assert.match(
    workflow,
    /inputs\.kubernetes[\s\S]+node deploy\/scripts\/ci-tools.mjs all[\s\S]+run: pnpm test:k8s\n/,
  );
});

test("BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const first = readFileSync("docs/PROGRESS.md", "utf8").split("## R19 ·")[1].split("## R20 ·")[0];

  assert.match(first, /42162f64d4606ba0814ce2bdffb15c4ab3861984/);
  assert.match(first, /51908962906.*160489550963.*160489551207.*заблокировано/);
  assert.match(first, /The job was not started because recent account payments have failed/);
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.doesNotMatch(workflow, /continue-on-error:\s*true/);
  for (const [, ref] of workflow.matchAll(/uses:\s*([^\s]+)/g)) assert.match(ref, /@[a-f0-9]{40}$/);
  const security = workflow.split("\n  security:")[1].split("\n  verify:")[0];

  assert.match(security, /gitleaks:.*@sha256:[\da-f]{64}/);
  assert.match(security, /node scripts\/scan-dependencies.mjs/);
  const verify = workflow.split("\n  verify:")[1].split(/\n  [\w-]+:/)[0];
  let index = -1;

  for (const command of [
    "install --frozen-lockfile",
    "lint",
    "format:check",
    "typecheck",
    "arch:check",
    "api:check",
    "docs:check",
    "test",
    "build --skip-nx-cache",
    "test:integration",
    "demo:proof",
    "test:smoke",
    "test:e2e",
  ]) {
    const next = verify.indexOf(`run: pnpm ${command}\n`);

    assert.ok(next > index, command);
    assert.ok(first.includes(`\`pnpm ${command}\``), command);
    index = next;
  }

  assert.match(
    verify,
    /inputs.extended[\s\S]+test:observability[\s\S]+inputs.extended[\s\S]+test:load/,
  );
});
