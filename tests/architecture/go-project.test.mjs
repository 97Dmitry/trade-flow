import assert from "node:assert/strict";
import { test } from "node:test";
import { check } from "../../tools/architecture/check.mjs";
import { projects } from "../../tools/architecture/projects.mjs";
import { workspace } from "./fixtures/workspace.mjs";

test("BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета", (t) => {
  const service = {
    id: "analytics",
    root: "apps/analytics",
    nxName: "analytics",
    type: "app",
    language: "go",
    checks: ["packages", "schemas"],
  };
  const list = [...projects.filter((p) => p.language !== "go"), service];
  const inputs = ["{projectRoot}/**/*", "{workspaceRoot}/libs/contracts/events/**/*"];
  const project = {
    name: "analytics",
    implicitDependencies: ["@tradeflow/contracts"],
    tags: ["scope:analytics", "type:app"],
    targets: {
      build: {
        command: "go build -o ../../dist/analytics/main ./cmd",
        outputs: ["{workspaceRoot}/dist/analytics"],
        inputs,
      },
      test: { command: "go test ./...", inputs },
    },
  };
  const files = {
    "apps/analytics/go.mod": "module example.invalid/report\n\ngo 1.24\n",
    "apps/analytics/project.json": project,
    "apps/analytics/cmd/main.go":
      'package main\nimport _ "example.invalid/report/internal/application"\nfunc main() {}',
    "apps/analytics/internal/application/count.go":
      "package application\nfunc Count() int {return 1}",
    "apps/analytics/internal/infrastructure/db.go":
      'package infrastructure\nimport _ "database/sql"\n',
  };
  const verify = (extra) => check(workspace(t, { ...files, ...extra }), list);
  const ok = verify({});

  assert.deepEqual(ok.errors, []);
  assert.deepEqual(
    ok.edges.get("analytics").map((e) => e.to),
    ["contracts"],
  );
  const wrong = verify({
    "apps/analytics/internal/application/count.go":
      'package application\nimport _ "example.invalid/report/internal/infrastructure"\n',
  });

  assert.match(wrong.errors.join("\n"), /application.*infrastructure/);
  const stale = verify({ "apps/analytics/project.json": { ...project, implicitDependencies: [] } });

  assert.match(stale.errors.join("\n"), /contracts/);
  const cache = verify({
    "apps/analytics/project.json": {
      ...project,
      targets: { ...project.targets, test: { command: "go test ./..." } },
    },
  });

  assert.match(cache.errors.join("\n"), /inputs/);
});
