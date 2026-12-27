import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { check } from "../../tools/architecture/check.mjs";
import { projects, validateProjects } from "../../tools/architecture/projects.mjs";
import { workspace } from "./fixtures/workspace.mjs";

function verify(graph, edges) {
  validateProjects(projects);
  const names = new Map();

  assert.equal(
    Object.keys(graph.nodes).length,
    projects.length,
    "лишний или пропущенный проект Nx",
  );

  for (const { root, id, type, nxName } of projects) {
    const matches = Object.values(graph.nodes).filter((node) => node.data.root === root);

    assert.equal(matches.length, 1, `${root}: нужен один проект Nx`);
    const [project] = matches;

    assert.equal(project.name, nxName, `${root}: имя Nx`);
    names.set(id, nxName);
    const tags = project.data.tags.filter((tag) => /^(scope|type):/.test(tag));

    assert.deepEqual(tags.sort(), [`scope:${id}`, `type:${type}`], `${root}: теги Nx`);
  }

  for (const [id, name] of names) {
    const expected = new Set(edges.get(id).map(({ to }) => names.get(to)));
    if (id === "web") expected.add(names.get("contracts"));

    const actual = new Set(
      graph.dependencies[name]
        .filter(({ target }) => graph.nodes[target])
        .map(({ target }) => target),
    );

    assert.deepEqual(
      actual,
      expected,
      `${name}: зависимости Nx должны совпадать с импортами и манифестами`,
    );
  }
}

test("BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера", (t) => {
  for (const field of ["id", "nxName", "root"]) {
    const duplicate = { ...projects[0], [field]: projects[1][field] };

    assert.throws(() => validateProjects([duplicate, ...projects.slice(1)]), new RegExp(field));
  }

  const root = workspace(t, {
    "apps/unknown/src/index.ts": "export {}",
    "apps/web/src/shared/transport.ts": "import 'kafkajs'",
    "apps/web/app/route.ts": 'export const fetchData = () => db.query("SELECT * FROM wallets")',
    "libs/backend/auction/src/domain/fact.ts": "import 'kafkajs'",
    "apps/api/src/consumer.ts": "import '../../../apps/analytics/internal/consumer.go'",
    "apps/search/src/index.ts": "import '@tradeflow/ledger/infrastructure/persistence'",
    "apps/search/package.json": { name: "@tradeflow/search" },
    "apps/search/tsconfig.json": {},
  });
  const list = [
    ...projects.filter((p) => p.language === "ts" && p.id !== "search"),
    {
      id: "search",
      root: "apps/search",
      nxName: "search",
      type: "app",
      language: "ts",
      checks: ["imports"],
    },
  ];
  const { errors } = check(root, list);
  for (const source of [
    "apps/unknown",
    "transport.ts",
    "route.ts",
    "fact.ts",
    "consumer.ts",
    "apps/search/src/index.ts",
  ])
    assert.ok(
      errors.some((message) => message.includes(source)),
      `${source}: ${errors.join("\n")}`,
    );
});

test("свежий граф Nx: все проекты, теги и зависимости, включая web → contracts", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "tf-nx-"));

  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, "graph.json");
  const result = spawnSync("node_modules/.bin/nx", ["graph", `--file=${output}`], {
    encoding: "utf8",
    timeout: 90000,
    env: {
      ...process.env,
      NX_DAEMON: "false",
      NX_NO_CLOUD: "true",
      NX_WORKSPACE_DATA_DIRECTORY: join(dir, "workspace-data"),
      NX_CACHE_DIRECTORY: join(dir, "cache"),
    },
  });

  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const { graph } = JSON.parse(readFileSync(output, "utf8"));
  const { edges, errors } = check();

  assert.deepEqual(errors, []);
  verify(graph, edges);
  const web = Object.values(graph.nodes).find((node) => node.data.root === "apps/web");
  const missing = { ...graph.dependencies, [web.name]: [] };

  assert.throws(() => verify({ ...graph, dependencies: missing }, edges), /зависимости Nx/);
  const untagged = { ...web, data: { ...web.data, tags: ["scope:web"] } };
  const nodes = { ...graph.nodes, [web.name]: untagged };

  assert.throws(() => verify({ ...graph, nodes }, edges), /apps\/web: теги Nx/);
});
