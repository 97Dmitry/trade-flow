// Загружается через --require только в отдельном процессе теста. Потеря
// происходит после записи в настоящий кластер, без замены самой операции.
const { createRequire } = require("node:module");
const { cli, search } = require("../../support/apps.cjs");
const cp = require("node:child_process");

const fault = process.env.INTERRUPT_SWITCH;

if (process.argv[1].endsWith("search/dist/cli.js")) {
  const { SearchNode } = search("./dist/infrastructure/opensearch/writer");
  const request = SearchNode.prototype.request;
  let changed = false;

  SearchNode.prototype.request = async function (method, path, ...args) {
    if (changed && method === "GET" && fault === "read") throw Error("CONFIRMATION_LOST");

    const data = await request.call(this, method, path, ...args);

    if (path === "/_aliases" && method === "POST") {
      if (process.env.COUNT_MOVES)
        require("node:fs").appendFileSync(process.env.COUNT_MOVES, "move\n", { mode: 0o600 });
      changed = true;
      if (fault === "post") process.exit(73);
    }

    return data;
  };
} else {
  const { Client } = createRequire(cli.resolve("@tradeflow/platform/cli"))("pg");
  const query = Client.prototype.query;
  let activating = false;

  Client.prototype.query = async function (sql, ...args) {
    const result = await query.call(this, sql, ...args);
    if (typeof sql === "string" && /UPDATE search_switches[\s\S]*phase = 'committed'/.test(sql))
      activating = true;
    if (activating && sql === "COMMIT" && fault === "commit") throw Error("ACK_LOST");

    return result;
  };

  const spawn = cp.spawnSync;

  cp.spawnSync = (bin, args, options) =>
    spawn(bin, ["--require", __filename, ...args], {
      ...options,
      env: { ...options.env, INTERRUPT_SWITCH: fault, COUNT_MOVES: process.env.COUNT_MOVES },
    });
}
