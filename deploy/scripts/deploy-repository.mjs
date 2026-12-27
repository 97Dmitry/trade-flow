import assert from "node:assert/strict";
import { lstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { text } from "./local.mjs";

// Копируем только перечисленные материалы выпуска. Контекст сборки приложений,
// локальное состояние, Helm history и каталоги .git в этот список не входят.
const chartFiles = [
  "Chart.yaml",
  "values.yaml",
  "values.schema.json",
  "templates/_helpers.tpl",
  "templates/workloads/applications.yaml",
  "templates/services/services.yaml",
  "templates/scaling/autoscale.yaml",
  "templates/jobs/schema.yaml",
  "templates/jobs/smoke.yaml",
];
const environment = "deploy/environments/local/core.yaml";

export function releaseFiles(state, release, paused) {
  assert.equal(state.mode, "gitops");
  assert.equal(state.profile, "core");
  assert.match(release.tag, /^tf-[a-f0-9]{16}-[a-f0-9]{12}$/);
  assert(release.tag.startsWith(state.name + "-"));
  assert.match(release.rollout, /^[a-z0-9-]{1,40}$/);
  const files = new Map();

  for (const name of chartFiles) {
    const path = "deploy/charts/tradeflow/" + name;

    assert(lstatSync(path).isFile() && realpathSync(path) === resolve(path));
    files.set(path, text(path));
  }

  files.set(
    environment,
    JSON.stringify(
      {
        profile: "core",
        mode: "gitops",
        tag: release.tag,
        publicPort: state.port,
        nodeAddress: state.nodeAddress,
        rollout: release.rollout,
        paused,
      },
      null,
      2,
    ) + "\n",
  );

  return files;
}

const oid = /^[a-f0-9]{40}$/;

function exec(c, input) {
  assert.equal(c.s.mode, "gitops");

  return c.argo(["exec", "-i", "deployment/deploy-git", "--", "sh", "-eu"], {
    input: `cd /repo/tradeflow.git
git config user.name tradeflow-local
git config user.email release@localhost
${input}
git rev-parse HEAD\n`,
    quiet: true,
  });
}

export function commit(c, release) {
  const files = releaseFiles(c.s, release, false);
  const operations = [];

  if (c.s.release) {
    assert.match(c.s.release.revision, oid);
    operations.push(`test "$(git rev-parse HEAD)" = '${c.s.release.revision}'`);
  }

  for (const [path, data] of files) {
    assert.match(path, /^deploy\/[a-zA-Z0-9/_.-]+$/);
    operations.push(
      `mkdir -p '${path.slice(0, path.lastIndexOf("/"))}'`,
      `printf '%s' '${Buffer.from(data).toString("base64")}' | base64 -d > '${path}'`,
    );
  }

  const result = exec(
    c,
    `${operations.join("\n")}
git add -- ${[...files.keys()].join(" ")}
if ! git diff --cached --quiet; then git commit -q -m 'Apply ${release.rollout}'; fi
git ls-tree -r --name-only HEAD`,
  ).split("\n");
  const hash = result.pop();

  assert.match(hash, oid);
  assert.deepEqual(result, [...files.keys()].sort(), "В репозиторий попал посторонний файл");

  return hash;
}

// Пауза меняет только состояние уже применённого окружения. Исходники
// следующего выпуска могут отличаться от живого chart на момент остановки.
export function commitPause(c, revision) {
  assert.match(revision, oid);
  const hash = exec(
    c,
    `test "$(git rev-parse HEAD)" = '${revision}'
test -z "$(git status --porcelain)"
sed -i 's/^  "paused": false$/  "paused": true/' '${environment}'
git commit -q -m 'Pause' -- '${environment}'`,
  );

  assert.match(hash, oid);
  assert.notEqual(hash, revision);

  return hash;
}

export function revert(c, revision, target) {
  assert.match(revision, oid);
  assert.match(target, oid);
  assert.notEqual(target, revision);
  // Между выпусками могли быть паузы и возобновления. До создания
  // обратного коммита проверяем всё дерево предыдущего выпуска.
  const hash = exec(
    c,
    `test -z "$(git status --porcelain)"
if test "$(git rev-parse HEAD)" = '${revision}'; then
  git merge-base --is-ancestor '${target}' '${revision}'
  git revert --no-commit '${target}..${revision}' >/dev/null
  git diff --cached --quiet '${target}' --
  git commit -q -m 'Revert to ${target}'
else
  # Повтор после сбоя синхронизации уже созданного обратного коммита.
  test "$(git rev-parse HEAD^)" = '${revision}'
  git diff --quiet '${target}' HEAD --
fi`,
  );

  assert.match(hash, oid);
  assert.notEqual(hash, revision);

  return hash;
}
