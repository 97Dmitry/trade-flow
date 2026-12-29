import { parseArgs } from "node:util";
import { stack } from "./lib/stack.mjs";
import { generation } from "./lib/analytics-services.mjs";
import { replace, replacementArgs } from "./lib/replace.mjs";

const run = ["run", "--rm", "-T", "--no-deps"];

function next(known) {
  let i = 1;
  while (known.includes("g" + String(i).padStart(4, "0"))) i++;

  return "g" + String(i).padStart(4, "0");
}

function restartGateway(s) {
  s.compose(["up", "-d", "--no-deps", "--wait", "api", "web"]);
  s.compose(["up", "-d", "--no-deps", "--force-recreate", "--wait", "proxy"]);
}

// Даже при незавершённой замене обе стороны должны читать одну схему.
// До успешного завершения DDL новые потребители ещё не запущены.
export function migrateKnown(s) {
  const { known } = s.analytics;
  if (!known.length) return;

  s.compose(["up", "-d", "--wait", "clickhouse"]);
  for (const id of known)
    s.compose([...run, "-e", "CH_GENERATION=" + generation(id), "analytics-migrate"]);
}

export function analytics(s, command, requested) {
  if (!s.analytics) throw Error("Требуется профиль analytics или full");

  if (command === "replace") {
    generation(requested.to);

    return replace(s, "analytics", requested, restartGateway);
  }

  if (s.analytics.pending && command !== "disable")
    throw Error("Сначала завершите analytics:replace");

  const { known, active } = s.analytics;
  const id = generation(
    requested ?? (command === "rebuild" ? next(known) : (active ?? next(known))),
  );
  const set = ["-e", "CH_GENERATION=" + id];

  console.log(`Аналитика: ${command} ${id}`);

  if (command === "migrate" || command === "rebuild") {
    if (command === "rebuild" && known.includes(id)) throw Error("Требуется новое поколение");
    s.compose([...run, ...set, "analytics-migrate"]);
    if (command === "migrate") return;

    const exec = (...args) => JSON.parse(s.compose([...run, "events-analytics", ...args], true));
    const { archive, hash } = exec("events:export", "--consumer", "analytics");
    const { digest } = exec(
      "events:bootstrap-data",
      "--consumer",
      "analytics",
      "--archive",
      archive,
      "--hash",
      hash,
      "--generation",
      id,
    );

    s.compose([...run, ...set, "analytics-import", "control", "staged", digest]);
    known.push(id);
    s.save();
    s.compose([
      "up",
      "--no-deps",
      "-d",
      "--wait",
      "analytics-api-" + id,
      "analytics-consumer-" + id,
    ]);
    console.log(
      exec(
        "events:fence",
        "--consumer",
        "analytics",
        "--archive",
        archive,
        "--hash",
        hash,
        "--generation",
        id,
      ),
    );
    console.log("Чтение по-прежнему закреплено за:", active ?? "отключено");

    return id;
  }

  if (command === "disable") {
    s.analytics.active = null;
    s.save();
    restartGateway(s);

    return;
  }

  if (!known.includes(id) || !["verify", "switch", "rollback"].includes(command))
    throw Error("Неизвестное поколение или команда");
  if (command !== "verify" && !requested) throw Error("Укажите --generation");
  s.compose([
    ...run,
    "analytics-verify",
    "events:check-analytics",
    "--generation",
    id,
    ...(command === "verify" ? [] : ["--activate", ...(active ? ["--live"] : [])]),
  ]);

  if (command !== "verify") {
    s.analytics.active = id;
    s.save();
    restartGateway(s);
  }
}

if (import.meta.main && process.argv[2] === "replace")
  analytics(stack(), "replace", replacementArgs(process.argv.slice(3)));
else if (import.meta.main) {
  const { values } = parseArgs({
    args: process.argv.slice(3),
    options: { generation: { type: "string" } },
  });

  analytics(stack(), process.argv[2], values.generation);
}
