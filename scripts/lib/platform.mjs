import assert from "node:assert/strict";
import { registry } from "./docs-registry.mjs";
import { group } from "./requirements.mjs";

// Команды с разным профилем имеют разные ключи в журнале.
const stages = new Map([
  [
    "0",
    [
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
      "test:dev",
      "test:e2e",
      "test:load",
    ],
  ],
  [
    "3.0",
    [
      "events:check",
      "check:go",
      "test:go:contracts",
      "test:go:race",
      "test:events",
      "test:notifications",
    ],
  ],
  ["3.1", ["test:analytics"]],
  ["3.2", ["test:search", "search:evaluate"]],
  [
    "4.0",
    ["k8s:check", "k8s:test:headlamp", "k8s:test:core", "k8s:test:gitops", "k8s:test:profiles"],
  ],
]);
export const profiles = new Map([
  ["core", "demo:proof"],
  ["events", "smoke:events"],
  ["analytics", "smoke:analytics"],
  ["search", "smoke:search"],
  ["full", "smoke:full"],
]);
export const versions = [...stages.keys()];

export function plan(through) {
  assert(stages.has(through), `Неизвестная версия: ${through}`);

  return versions.slice(0, versions.indexOf(through) + 1).flatMap((key) => stages.get(key));
}

export function requireChecks(through, commands) {
  assert.deepEqual(commands, plan(through), "Пропущен обязательный шаг");
  const groups = [
    "Ядро",
    "Этап 0",
    ...versions.slice(1, versions.indexOf(through) + 1).map((v) => `v${v}`),
  ];
  const checks = new Map();

  for (const [id, , , ...tests] of registry) {
    if (!groups.includes(group(id))) continue;

    for (const [, , command] of tests) {
      const key = command.slice(5);

      assert(commands.includes(key), `Нет команды ${key} для ${id}`);
      if (!checks.has(key)) checks.set(key, new Set());
      checks.get(key).add(id);
    }
  }

  return checks;
}
