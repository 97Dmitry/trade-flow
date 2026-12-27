import { parseArgs } from "node:util";
import { randomUUID } from "node:crypto";
import { stack } from "./lib/stack.mjs";
import { searchGeneration } from "./lib/search-services.mjs";
import { replace, replacementArgs } from "./lib/replace.mjs";

const run = ["run", "--rm", "-T", "--no-deps"];
const indexer = (id) => `search-indexer-${id}`;

function next(known) {
  const used = new Set(known);

  for (let i = 1; i <= 999999; i++) {
    const id = "g" + String(i).padStart(4, "0");
    if (!used.has(id)) return id;
  }

  throw Error("Исчерпаны номера поколений");
}

function engine(s, mode) {
  if (!["postgres", "shadow", "opensearch"].includes(mode))
    throw Error("search:engine postgres|shadow|opensearch");
  if (mode !== "postgres") search(s, "verify");
  s.search.engine = mode;
  s.save();
  s.compose(["up", "-d", "--no-deps", "--wait", "api"]);
  s.compose(["up", "-d", "--no-deps", "--force-recreate", "--wait", "proxy"]);
  console.log("Каталог:", mode);
}

export function search(s, command, requested) {
  if (!s.search) throw Error("Требуется профиль search или full");
  if (command === "engine") return engine(s, requested);

  const state = s.search;

  if (command === "replace") {
    searchGeneration(requested.to);

    return replace(s, "search", requested);
  }

  if (state.pending?.hash) throw Error("Сначала завершите search:replace");

  const { known, active, previous, sources } = state;
  const create = command === "bootstrap" || command === "rebuild";
  const id = searchGeneration(
    requested ?? (create ? next(known) : command === "rollback" ? previous : active),
  );
  const exec = (...args) => JSON.parse(s.compose([...run, "events-search", ...args], true));
  const snapshot = ({ archive, hash }) => [
    "--consumer",
    "search",
    "--archive",
    archive,
    "--hash",
    hash,
    "--generation",
    id,
  ];
  const fence = () => console.log(exec("events:fence", ...snapshot(sources[id])));

  console.log("Поиск:", command, id);

  if (create) {
    if (known.includes(id)) throw Error("Требуется новое поколение");
    s.writer(id);
    const set = ["-e", "SEARCH_GENERATION=" + id];

    s.compose([...run, ...set, "search-bootstrap"]);
    if (command === "bootstrap") return id;

    const { archive, hash } = exec("events:export", "--consumer", "search");
    const { digest } = exec("events:bootstrap-data", ...snapshot({ archive, hash }));

    s.compose([
      ...run,
      ...set,
      "-e",
      "SEARCH_USER=tf_writer_" + id,
      "search-import",
      "staged",
      digest,
    ]);
    known.push(id);
    sources[id] = { archive, hash };
    s.save();
    s.compose(["up", "--no-deps", "-d", "--wait", "--build", indexer(id)]);
    fence();
    console.log("Поколение чтения:", active ?? "отключено");

    return id;
  }

  if (!known.includes(id) || !["verify", "switch", "rollback"].includes(command))
    throw Error("Неизвестное поколение или команда");
  if (command === "switch" && !requested) throw Error("Укажите --generation");
  if (command === "rollback" && id !== previous)
    throw Error("Допустим откат только к предыдущему поколению");

  const activate = command !== "verify" && id !== active;
  if (active && activate) s.compose(["start", indexer(active)]);
  if (state.pending && (!activate || state.pending.to !== id || state.pending.from !== active))
    throw Error("Сначала возобновите search:switch --generation " + state.pending.to);
  fence();

  if (activate && !state.pending) {
    state.pending = { id: randomUUID(), from: active, to: id };
    s.save();
  }

  s.compose([
    ...run,
    "search-verify",
    "events:check-search",
    "--generation",
    id,
    ...(activate
      ? [
          "--activate",
          "--operation",
          state.pending.id,
          "--from",
          active ?? "none",
          ...(active ? ["--live"] : []),
        ]
      : []),
  ]);

  if (activate) {
    state.previous = active;
    state.active = id;
    delete state.pending;
    s.save();
  }
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);

  if (command === "engine" && args.length === 1) search(stack(), command, args[0]);
  else if (command === "replace") search(stack(), command, replacementArgs(args));
  else {
    const { values } = parseArgs({ args, options: { generation: { type: "string" } } });

    search(stack(), command, values.generation);
  }
}
