import "reflect-metadata";
import { eventFailure } from "./commands/event-failure";
import { devtoolsConfig } from "./safety/devtools";
import { requireDemoDatabase } from "./safety/require-demo-database";

async function run(command: string) {
  if (command?.startsWith("events:")) {
    const { runEvents } = await import("./commands/events.js");

    console.log(JSON.stringify(await runEvents(command, process.argv.slice(3))));

    return;
  }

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

  if (command === "devtools") {
    const config = devtoolsConfig(url);
    const { runDemo } = await import("./cli.module.js");

    return runDemo(command, config);
  }

  if (!["demo:seed", "demo:round", "demo:catalog"].includes(command)) {
    throw new Error("Unknown command");
  }

  requireDemoDatabase(url);
  const { runDemo } = await import("./cli.module.js");

  return runDemo(command);
}

run(process.argv[2]).catch((error) => {
  const message =
    process.argv[2] === "devtools" ? "Local DevTools unavailable" : String(error.message);

  console.error(
    "Command failed:",
    process.argv[2]?.startsWith("events:") ? eventFailure(message) : message,
  );
  process.exitCode = 1;
});
