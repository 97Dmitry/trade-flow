import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const roots = new Set([
  "apps",
  "libs",
  "tests",
  "k6",
  "infra",
  "scripts",
  "tools",
  ".github",
  "db",
  "fixtures",
  "deploy",
  "benchmarks",
]);
const ignored = new Set([
  "node_modules",
  ".pnpm",
  ".pnpm-store",
  ".git",
  "dist",
  "dist-dev",
  "build",
  "out",
  ".next",
  ".nx",
  ".cache",
  "coverage",
  "artifacts",
  "playwright-report",
  "test-results",
  ".turbo",
  "next-env.d.ts",
  ".DS_Store",
  ".idea",
  ".vscode",
]);

export function sourceInput(path, executable) {
  if (path === ".env.example" || /^go\.(mod|sum|work|work\.sum)$/.test(path)) return true;

  const names = path.split("/");
  const name = names.at(-1);
  if (names.some((part) => ignored.has(part) || /^\.env(?:\.|$)/.test(part))) return false;
  if (/\.(?:md|mdx|tsbuildinfo|log|dump|backup|swp|swo)$/i.test(name)) return false;
  if (names.length > 1) return roots.has(names[0]);

  return (
    executable ||
    /^(?:Dockerfile|\.dockerignore|\.gitignore|\.gitleaks\.toml)$|\.(?:json|ya?ml|[cm]?[jt]s|sh)$/.test(
      name,
    )
  );
}

function* files(dir = "") {
  for (const item of readdirSync(dir || ".", { withFileTypes: true })) {
    const path = join(dir, item.name);

    if (item.isDirectory()) {
      if ((dir || roots.has(item.name)) && !ignored.has(item.name)) yield* files(path);
    } else if (item.isFile()) {
      const executable = Boolean(statSync(path).mode & 0o111);
      if (sourceInput(path, executable)) yield [path, executable];
    }
  }
}

export function version(inputs = files(), read = readFileSync) {
  const records = Array.from(inputs, ([path, executable]) => {
    const digest = createHash("sha256").update(read(path)).digest("hex");

    return JSON.stringify([path, executable, digest]);
  });

  return `sha256:${createHash("sha256").update(records.sort().join("\n")).digest("hex")}`;
}
