import assert from "node:assert/strict";
import { lstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { random, text } from "./local.mjs";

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
  assert(release.tag.startsWith(state.namespace + "-"));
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
test "$(git symbolic-ref HEAD)" = refs/heads/main
test -z "$(git status --porcelain)"
${input}\n`,
    quiet: true,
  });
}

function writeFiles(c, release) {
  const files = releaseFiles(c.s, release, false);
  const operations = [];

  for (const [path, data] of files) {
    assert.match(path, /^deploy\/[a-zA-Z0-9/_.-]+$/);
    operations.push(
      `mkdir -p '${path.slice(0, path.lastIndexOf("/"))}'`,
      `printf '%s' '${Buffer.from(data).toString("base64")}' | base64 -d > '${path}'`,
    );
  }

  return `${operations.join("\n")}
git add -- ${[...files.keys()].join(" ")}
test "$(git ls-files)" = '${[...files.keys()].sort().join("\n")}'`;
}

export function revert(c, revision, target) {
  assert.match(revision, oid);
  assert.match(target, oid);
  assert.notEqual(target, revision);
  assert.equal(c.s.mode, "gitops");

  return `git merge-base --is-ancestor '${target}' '${revision}'
git revert --no-commit '${target}..${revision}' >/dev/null
git diff --cached --quiet '${target}' --`;
}

export function head(c) {
  const line = exec(
    c,
    `if git rev-parse --verify HEAD >/dev/null 2>&1; then git show -s --format='%H %T %P %s' HEAD; fi`,
  );
  if (!line) return null;

  const [revision, tree, parent, ...message] = line.split(" ");

  assert.match(revision, oid);
  assert.match(tree, oid);

  return { revision, tree, parent: parent || null, message: message.join(" ") };
}

// Подготовка и git revert происходят в частной копии в том же Pod. До
// записи намерения исходный HEAD, рабочая копия и индекс не меняются.
function stage(c, { action, parent, target }) {
  if (parent !== null) assert.match(parent, oid);

  const change =
    action === "pause"
      ? `sed -i 's/^  "paused": false$/  "paused": true/' '${environment}'
git add -- '${environment}'`
      : ["revert", "resume", "recover"].includes(action)
        ? revert(c, parent, target.revision)
        : writeFiles(c, target);

  return `source_dir=$PWD
tmp=$(mktemp -d /repo/prepare.XXXXXXXX)
trap 'rm -rf "$tmp"' EXIT
${
  parent
    ? `git clone -q --no-hardlinks . "$tmp"
cd "$tmp"
test "$(git rev-parse HEAD)" = '${parent}'`
    : `cd "$tmp"
git init -q --initial-branch=main`
}
git config user.name tradeflow-local
git config user.email release@localhost
${change}
${parent ? "if git diff --cached --quiet; then exit 1; fi" : ""}`;
}

export function prepare(c, action, target, details = {}) {
  c.guard();
  assert(["initial", "release", "revert", "pause", "resume", "recover"].includes(action));
  const parent =
    action === "recover"
      ? details.failed.revision
      : (c.s.pauseRevision ?? c.s.release?.revision ?? null);
  const current = head(c);

  assert.equal(current?.revision ?? null, parent, "Посторонний HEAD в Git стенда");
  if (action === "recover") confirmHead(c, details.failed, current);

  const id = random(12);
  const intent = { ...details, id, action, target, parent, phase: "prepared" };

  intent.tree = exec(
    c,
    `${stage(c, intent)}
git write-tree`,
  );
  assert.match(intent.tree, oid);
  c.s.pendingGit = intent;
  c.persist();

  return intent;
}

export function confirmHead(c, intent, current = head(c)) {
  assert(
    current &&
      current.tree === intent.tree &&
      current.parent === intent.parent &&
      current.message === `TradeFlow ${intent.action} ${intent.id}` &&
      (!intent.revision || current.revision === intent.revision),
    "Посторонний HEAD: сохраните состояние и проверьте родителя, дерево и ID операции",
  );

  return current.revision;
}

export function needsCommit(c, intent) {
  const current = head(c);

  if ((current?.revision ?? null) === intent.parent) {
    assert.equal(intent.phase, "prepared", "Ветка вернулась к родителю после публикации");

    return true;
  }

  confirmHead(c, intent, current);

  return false;
}

export function publish(c, intent) {
  const { parent, action, id, tree } = intent;

  assert.match(id, /^[a-f0-9]{24}$/);
  assert.match(tree, oid);
  assert(["initial", "release", "revert", "pause", "resume", "recover"].includes(action));

  if (needsCommit(c, intent)) {
    exec(
      c,
      `${stage(c, intent)}
test "$(git write-tree)" = '${tree}'
git commit -q -m 'TradeFlow ${action} ${id}'
next=$(git rev-parse HEAD)
cd "$source_dir"
test -z "$(git status --porcelain)"
test "$(git rev-parse --verify -q HEAD || :)" = '${parent ?? ""}'
git fetch -q --no-tags --no-write-fetch-head "$tmp" "$next"
git merge -q --ff-only "$next" >/dev/null`,
    );
  }

  const revision = confirmHead(c, intent);

  if (!intent.revision) {
    Object.assign(intent, { revision, phase: "committed" });
    c.persist();
  }

  return revision;
}
