// Тест заменяет только адреса Docker Compose. CLI запускает настоящий Go control.
const child = require("node:child_process");
const { resolve } = require("node:path");
const { syncBuiltinESMExports } = require("node:module");

const spawn = child.spawnSync;

if (!/^[a-f0-9]{16}$/.test(process.env.TF_RUN) || !/^127\.0\.0\.1:\d+$/.test(process.env.CH_ADDR))
  throw Error("Isolated test runner required");

child.spawnSync = (cmd, args, options) => {
  if (cmd !== "/usr/local/bin/control" || args[0] !== "reconcile") return spawn(cmd, args, options);

  const input = JSON.parse(options.input);
  if (process.env.TF_SLICE === "1")
    input.controls.find((c) => c.id.startsWith("turnover:")).total++;

  return spawn(resolve("dist/analytics/control"), args, {
    ...options,
    input: JSON.stringify(input),
    env: {
      ...options.env,
      CH_ADDR: process.env.CH_ADDR,
      CH_GENERATION: process.env.CH_GENERATION,
    },
  });
};

syncBuiltinESMExports();
