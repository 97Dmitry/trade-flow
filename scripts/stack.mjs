import { stack } from "./lib/stack.mjs";
import { events } from "./events.mjs";
import { analytics } from "./analytics.mjs";

const [command, profile, ...flags] = process.argv.slice(2);
if (
  !["up", "down", "status"].includes(command) ||
  flags.some((f) => f !== "--observability") ||
  Boolean(profile) !== (command === "up")
)
  throw Error("stack:up events|analytics [--observability] | stack:down | stack:status");

const s = stack(profile, flags.includes("--observability"));

console.log(`${s.project} (${s.profile}), http://127.0.0.1:${s.port}`);
if (command === "up") {
  s.compose(["config", "--quiet"]);
  if (s.analytics)
    s.compose(["--profile", "tools", "build", "analytics-migrate", "analytics-verify"]);
  s.compose(["up", "-d", "--wait", "--build", "--wait-timeout", "180"]);

  if (s.analytics && !s.analytics.known.length) {
    const id = analytics(s, "rebuild");

    analytics(s, "switch", id);
  }
} else if (command === "status") {
  s.compose(["ps", "-a"]);
  if (s.analytics) console.log("Аналитика:", s.analytics);
  events(s, "status", []);
} else s.compose(["down", "--timeout", "30"]);
