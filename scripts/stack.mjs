import { stack } from "./lib/stack.mjs";
import { events } from "./events.mjs";
import { analytics, migrateKnown } from "./analytics.mjs";
import { search } from "./search.mjs";

const [command, profile, ...flags] = process.argv.slice(2);
if (
  !["up", "down", "status"].includes(command) ||
  flags.some((f) => !["--observability", "--devtools"].includes(f)) ||
  new Set(flags).size !== flags.length ||
  Boolean(profile) !== (command === "up")
)
  throw Error(
    "stack:up events|analytics|search|full [--observability] [--devtools] | stack:down | stack:status",
  );

const s = stack(profile, flags.includes("--observability"), flags.includes("--devtools"));

console.log(`${s.project} (${s.profile}), http://127.0.0.1:${s.port}`);
if (s.devtools) console.log("DevTools: /devtools для владельца компании");
if (command === "up") {
  s.compose(["config", "--quiet"]);

  if (s.analytics) {
    s.compose(["--profile", "tools", "build", "analytics-migrate", "analytics-verify"]);
    migrateKnown(s);
  }

  if (s.search) s.compose(["--profile", "tools", "build", "search-bootstrap", "search-verify"]);
  s.compose(["up", "-d", "--wait", "--build", "--wait-timeout", "180"]);

  if (s.analytics && !s.analytics.known.length) {
    const id = analytics(s, "rebuild");

    analytics(s, "switch", id);
  }

  if (s.analytics?.pending) analytics(s, "replace", { ...s.analytics.pending, action: "apply" });

  if (s.search?.pending?.revision)
    throw Error(
      "Проверьте пересмотренный план и подтвердите его явно через search:replace --apply",
    );

  if (s.search?.pending?.hash) search(s, "replace", { ...s.search.pending, action: "apply" });
  else if (s.search && (!s.search.active || s.search.pending)) {
    const id = s.search.pending?.to ?? s.search.known[0] ?? search(s, "rebuild");

    search(s, "switch", id);
  }
} else if (command === "status") {
  s.compose(["ps", "-a"]);
  if (s.analytics) console.log("Аналитика:", s.analytics);

  if (s.search) {
    const { engine, active, previous, known, pending } = s.search;

    console.log("Поиск:", { engine, active, previous, known, pending });
  }

  events(s, "status", []);
} else s.compose(["down", "--timeout", "30"]);
