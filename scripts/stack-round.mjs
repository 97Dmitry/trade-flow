import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { once } from "node:events";
import { stack, definition } from "./lib/stack.mjs";
import { search } from "./search.mjs";
import { round } from "./lib/round.mjs";

const profile = process.argv[2];

definition(profile);
const own = !process.env.TF_STACK;

if (own) {
  const socket = createServer().listen(0, "127.0.0.1");

  await once(socket, "listening");
  process.env.PROXY_PORT = String(socket.address().port);
  await new Promise((resolve) => socket.close(resolve));
  process.env.TF_STACK = "smoke" + randomBytes(8).toString("hex");
}

const file = ".env.tf-stack-" + process.env.TF_STACK;
if (own) assert(!existsSync(file) && !existsSync(file + ".pki"));

try {
  if (own)
    execFileSync(process.execPath, ["scripts/stack.mjs", "up", profile], { stdio: "inherit" });

  const s = stack();

  assert.equal(s.profile, profile);
  if (own && s.search) search(s, "engine", "opensearch");

  const tools = (command) =>
    JSON.parse(s.compose(["run", "--rm", "--no-deps", "-T", "tools", command], true));
  const result = await round(`http://127.0.0.1:${s.port}`, tools("demo:round"), {
    analytics: !!s.analytics,
    engine: s.search?.engine,
  });

  assert.equal(tools("ledger:check").ok, true);
  console.log(JSON.stringify({ profile, ...result, ledger: "ok", browser: "ok" }));
} finally {
  if (own && existsSync(file)) {
    const s = stack();

    assert.equal(s.profile, profile);
    s.compose(["--profile", "tools", "down", "--volumes", "--timeout", "30"]);
    rmSync(file + ".pki", { recursive: true, force: true });
    rmSync(file);
  }
}
