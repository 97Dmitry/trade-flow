import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { version } from "./lib/docs-version.mjs";
import { image as searchImage } from "./lib/search-node.mjs";

const profiles = {
  kubernetes: [
    "pnpm k8s:check",
    "pnpm k8s:test:headlamp",
    "pnpm k8s:test:core",
    "pnpm k8s:test:gitops",
    "pnpm k8s:test:profiles",
  ],
  search: [
    "pnpm install --frozen-lockfile",
    `docker pull ${searchImage}`,
    "pnpm test:search",
    "pnpm search:evaluate",
    "pnpm smoke:search",
  ],
  analytics: [
    "pnpm install --frozen-lockfile",
    "go -C apps/analytics mod download",
    "docker pull clickhouse/clickhouse-server:26.8-alpine@sha256:19c4a766c2e309ef15cae17883e4525bf63f2e682c313610b0bbd193bfad25f9",
    "pnpm test:analytics",
    "pnpm smoke:analytics",
  ],
  events: [
    "pnpm install --frozen-lockfile",
    "go -C apps/analytics mod download",
    "pnpm events:check",
    "pnpm check:go",
    "pnpm test:go:contracts",
    "pnpm test:go:race",
    "pnpm test:events",
    "pnpm test:notifications",
    "pnpm smoke:events",
  ],
};
const [profile, mode] = process.argv.slice(2);
if (!Object.hasOwn(profiles, profile)) throw Error("Unknown profile");

const path = `artifacts/ci-${profile}.json`;

mkdirSync("artifacts", { recursive: true });

function text(command, ...args) {
  const r = spawnSync(command, args, { encoding: "utf8" });

  return r.status === 0 ? r.stdout.trim() : null;
}

function persist() {
  const passed = checks.filter((c) => c.status === "pass").length;
  const report = {
    profile,
    revision,
    runId: process.env.GITHUB_RUN_ID ?? "local",
    attempt: process.env.GITHUB_RUN_ATTEMPT ?? "1",
    sha: process.env.GITHUB_SHA ?? text("git", "rev-parse", "HEAD"),
    tools,
    checks,
    passed,
    total: checks.length,
  };

  writeFileSync(path, JSON.stringify(report, null, 2) + "\n");
}

const revision = version();
const tools = {
  node: process.version,
  go: text("go", "version"),
  pnpm: text("pnpm", "--version"),
  docker: text("docker", "version", "--format", "{{.Server.Version}}"),
  ...(profile === "kubernetes"
    ? {
        kind: text("kind", "version"),
        helm: text("helm", "version", "--short"),
        kubectl: text("kubectl", "version", "--client", "-o", "json"),
      }
    : {}),
};
const checks = profiles[profile].map((command) => ({ command, status: "skipped", exit: null }));

if (mode === "--finish") {
  if (!existsSync(path)) {
    checks[0].status = "blocked";
    persist();
  }
} else {
  persist();

  for (const item of checks) {
    const [cmd, ...args] = item.command.split(" ");

    item.status = "blocked";
    persist();
    const r = spawnSync(cmd, args, { stdio: "inherit" });

    item.exit = r.status;
    item.status = r.status === 0 ? "pass" : r.status === null ? "blocked" : "fail";
    persist();

    if (item.status !== "pass") {
      process.exitCode = r.status ?? 1;
      break;
    }
  }

  if (version() !== revision) throw Error("Source changed during verification");
}
