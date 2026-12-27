import { stack } from "./lib/stack.mjs";

if (process.argv.length !== 3 || process.argv[2] !== "bootstrap")
  throw Error("INVALID_EVENT_COMMAND");
stack().compose(["run", "-T", "--rm", "--no-deps", "topics", "events:bootstrap"]);
