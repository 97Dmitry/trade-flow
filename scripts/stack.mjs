import { stack } from "./lib/stack.mjs";
import { events } from "./events.mjs";

const [command, profile, ...flags] = process.argv.slice(2);
if (
  !["up", "down", "status"].includes(command) ||
  flags.some((f) => f !== "--observability") ||
  Boolean(profile) !== (command === "up")
)
  throw Error("stack:up events [--observability] | stack:down | stack:status");

const s = stack(profile, flags.includes("--observability"));

console.log(`${s.project} (${s.profile}), http://127.0.0.1:${s.port}`);
if (command === "up") {
  s.compose(["config", "--quiet"]);
  s.compose(["up", "-d", "--wait", "--build", "--wait-timeout", "180"]);
} else if (command === "status") {
  s.compose(["ps", "-a"]);
  events(s, "status", []);
} else s.compose(["down", "--timeout", "30"]);
