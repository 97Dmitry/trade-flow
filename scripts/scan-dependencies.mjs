import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  globSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

// pnpm 12 хранит служебный граф и граф workspace отдельными YAML-документами.
// Trivy при чтении только первого документа может завершиться успешно без проверки приложения.
const documents = readFileSync("pnpm-lock.yaml", "utf8")
  .split(/^---\s*$/m)
  .filter((s) => s.trim());

assert.equal(documents.length, 2, "Ожидались графы pnpm и workspace");
const manifests = [
  "package.json",
  ...globSync("apps/*/package.json"),
  ...globSync("libs/*/package.json"),
  ...globSync("libs/backend/*/package.json"),
];
const temp = mkdtempSync(join(tmpdir(), "tradeflow-scan-"));
// Контейнер без DAC_OVERRIDE читает только вложенный каталог с публичными манифестами.
const dir = join(temp, "manifests");
const image =
  "aquasec/trivy:0.70.0@sha256:be1190afcb28352bfddc4ddeb71470835d16462af68d310f9f4bca710961a41e";
const cache = join(temp, "db");
const container = [
  "run",
  "--rm",
  "--cap-drop=ALL",
  "--user",
  `${process.getuid()}:${process.getgid()}`,
  "-v",
  `${cache}:/cache`,
];
const command = [image, "fs", "--cache-dir=/cache", "--disable-telemetry"];

try {
  // Только загрузка публичной базы требует сети. При этом у контейнера нет файлов проекта.
  mkdirSync(cache, { mode: 0o700 });
  const download = spawnSync("docker", [...container, ...command, "--download-db-only"], {
    stdio: "inherit",
  });
  if (download.error) throw download.error;
  assert.equal(download.status, 0, "Trivy database unavailable");

  for (const [i, document] of documents.entries()) {
    assert.match(document, /^lockfileVersion:/m);

    for (const manifest of manifests) {
      const target = join(dir, String(i), manifest);

      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(manifest, target);
    }

    writeFileSync(join(dir, String(i), "pnpm-lock.yaml"), document);
  }

  const analytics = join(dir, "analytics");

  mkdirSync(analytics);
  copyFileSync("apps/analytics/go.mod", join(analytics, "go.mod"));
  copyFileSync("apps/analytics/go.sum", join(analytics, "go.sum"));

  const result = spawnSync(
    "docker",
    [
      ...container,
      "--network=none",
      "-v",
      `${dir}:/scan:ro`,
      ...command,
      "--skip-db-update",
      "--offline-scan",
      "--scanners",
      "vuln",
      "--include-dev-deps",
      "--severity",
      "HIGH,CRITICAL",
      "--format",
      "json",
      "--list-all-pkgs",
      "/scan",
    ],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] },
  );
  if (result.error) throw result.error;
  assert.equal(result.status, 0, "Trivy failed");
  const { Results = [] } = JSON.parse(result.stdout);
  const packages = Results.flatMap((r) => r.Packages ?? []);

  for (const name of [
    "pnpm",
    "@nestjs/core",
    "next",
    "react",
    "pg",
    "typescript",
    "github.com/ClickHouse/clickhouse-go/v2",
    "github.com/twmb/franz-go",
  ]) {
    assert(
      packages.some((p) => p.Name === name),
      `Trivy did not inspect ${name}`,
    );
  }

  const issues = Results.flatMap((r) => r.Vulnerabilities ?? []);

  console.log(`Trivy: проверено пакетов ${packages.length}; HIGH/CRITICAL: ${issues.length}`);
  for (const v of issues)
    console.error(v.VulnerabilityID, v.PkgName, v.InstalledVersion, v.FixedVersion);
  if (issues.length) process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
