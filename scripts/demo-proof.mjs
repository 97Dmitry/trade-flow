import { spawnSync } from "node:child_process";

// Печатаем диагностику сборки только при сбое. Данные демонстрации выдаёт сам тест.
const build = spawnSync("pnpm", ["build:server"], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
if (build.error) throw build.error;

if (build.status !== 0) {
  process.stderr.write(build.stdout + build.stderr);
  process.exitCode = build.status ?? 1;
} else {
  const proof = spawnSync(process.execPath, ["tests/support/isolated-runner.cjs", "--proof"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (proof.error) throw proof.error;

  for (const line of proof.stdout.split("\n")) {
    if (line && !line.startsWith("Применение миграции:")) console.log(line);
  }

  process.exitCode = proof.status ?? 1;
}
