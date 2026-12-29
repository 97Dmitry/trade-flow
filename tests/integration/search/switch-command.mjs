import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { search } from "../../../scripts/search.mjs";
import { replacementArgs } from "../../../scripts/lib/replace.mjs";

// Оператор работает синхронно. Тестовый сервер состояния проекций и
// действующие индексаторы должны обслуживать запросы даже при обрыве CLI.
const { to, fault, env, file, args } = workerData;
const saved = file ? JSON.parse(readFileSync(file, "utf8")) : workerData.saved;
const result = { saved };
const stack = {
  search: structuredClone(saved),
  save() {
    if (this.search.active === to && fault === "file") throw Error("SAVE_INTERRUPTED");
    if (fault === "revision" && this.search.pending?.hash !== saved.pending.hash)
      throw Error("REVISION_LOST");
    if (file) writeFileSync(file, JSON.stringify(this.search), { mode: 0o600 });
    result.saved = structuredClone(this.search);
  },
  compose(args) {
    if (args.includes("events:fence")) return "{}"; // Обе группы уже достигли барьера.
    if (args[0] === "start") return;

    const offset = args.indexOf("events:check-search");

    assert(offset >= 0);
    result.operation = args[args.indexOf("--operation") + 1];
    const cli = spawnSync(
      process.execPath,
      [
        "--require",
        import.meta.dirname + "/interrupt-switch.cjs",
        "apps/cli/dist/main.js",
        ...args.slice(offset),
      ],
      { timeout: 60000, encoding: "utf8", env: { ...env, INTERRUPT_SWITCH: fault ?? "" } },
    );

    if (cli.status !== 0)
      throw Error(cli.stderr?.match(/Command failed: ([A-Z_]+)/)?.[1] ?? "OPERATOR_FAILED");

    return cli.stdout;
  },
};

try {
  if (args) result.reply = search(stack, "replace", replacementArgs(args));
  else search(stack, "switch", to);
} catch (error) {
  result.failure = error.message;
}

parentPort.postMessage(result);
