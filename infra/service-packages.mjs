import { globSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";

// Этот скрипт запускается только в отдельном этапе Docker после компиляции.
if (process.cwd() !== "/app") throw new Error("Expected the service build stage");

for (const dir of globSync("libs/backend/*")) {
  const file = `${dir}/package.json`;
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  if (!manifest.exports["./cli"]) continue;
  delete manifest.exports["./cli"];
  writeFileSync(file, JSON.stringify(manifest));

  // Служебные входы есть и в корне пакета, и внутри отдельных адаптеров.
  for (const name of [
    "**/cli",
    "database/migrations-runner",
    "application/credit-demo",
    "infrastructure/persistence/demo-drafts",
    "messaging/archive/*",
    "messaging/kafka/bootstrap",
  ]) {
    for (const output of globSync(`${dir}/dist/${name}.*`)) unlinkSync(output);
  }
}
