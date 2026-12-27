import assert from "node:assert/strict";
import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

function ts(id, type, root, nxName = `@tradeflow/${id}`) {
  return { id, root, nxName, type, language: "ts", checks: ["imports", "exports", "workspace"] };
}

export const projects = [
  ...["api", "web", "cli", "worker", "notifications-delivery", "search"].map((id) =>
    ts(id, "app", `apps/${id}`, id),
  ),
  {
    id: "analytics",
    root: "apps/analytics",
    nxName: "analytics",
    type: "app",
    language: "go",
    checks: ["packages", "schemas"],
  },
  ts("contracts", "contract", "libs/contracts"),
  ts("platform", "platform", "libs/backend/platform"),
  ...["auction", "ledger", "organization", "identity", "notifications", "audit", "reporting"].map(
    (id) => ts(id, "context", `libs/backend/${id}`),
  ),
];

export function validateProjects(entries) {
  for (const field of ["id", "root", "nxName"]) {
    const seen = new Set();

    for (const project of entries) {
      const value = project[field];

      assert(value && !seen.has(value), `Отсутствует или повторяется ${field}: ${value}`);
      seen.add(value);
    }
  }

  for (const { id, root, language, checks, type } of entries) {
    assert(["app", "context", "contract", "platform"].includes(type), `Неизвестный тип: ${id}`);
    assert(
      ["ts", "go"].includes(language) &&
        checks.includes(language === "ts" ? "imports" : "packages"),
      `Правила проверки: ${id}`,
    );
    assert(/^(apps|libs)(\/[\w-]+)+$/.test(root), `Неверный root: ${root}`);
  }
}

export function checkRoots(root, entries, fail) {
  const known = new Set(entries.map((p) => p.root));

  for (const dir of ["apps", "libs", "libs/backend"]) {
    if (!existsSync(join(root, dir))) continue;

    for (const child of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (!child.isDirectory() || child.name.startsWith(".") || child.name === "node_modules")
        continue;

      const path = join(dir, child.name);
      if (path !== "libs/backend" && !known.has(path))
        fail(path, "реестр", "незарегистрированный проект");
    }
  }
}
