import "reflect-metadata";
import { requireDemoDatabase } from "./safety/require-demo-database";

async function run(command: string) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL required");

  if (command === "db:migrate") {
    const { migrate } = await import("@tradeflow/platform/cli");
    const { migrateDatabase } = await import("./commands/db-migrate.js");

    return migrateDatabase(migrate);
  }

  if (command === "ledger:check") {
    const { checkLedger } = await import("./commands/ledger-check.js");

    return checkLedger();
  }

  if (!["demo:seed", "demo:round", "demo:catalog"].includes(command)) {
    throw new Error("Unknown command");
  }

  requireDemoDatabase(url);
  const { runDemo } = await import("./cli.module.js");

  return runDemo(command);
}

run(process.argv[2]).catch((error) => {
  console.error("Command failed:", error.message);
  process.exitCode = 1;
});
