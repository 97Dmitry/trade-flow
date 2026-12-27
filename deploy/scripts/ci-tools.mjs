import assert from "node:assert/strict";
import { appendFileSync, chmodSync, copyFileSync, mkdtempSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { checkedAsset, lock, run } from "./local.mjs";

const { RUNNER_TEMP: root, GITHUB_PATH: output } = process.env;
const mode = process.argv[2];

assert.equal(process.platform, "linux");
assert.equal(process.arch, "x64");
assert(["helm", "all"].includes(mode));
assert(root && output && isAbsolute(root) && isAbsolute(output) && !/[\r\n]/.test(root));
const directory = mkdtempSync(join(root, "tf-bin-"));

for (const name of mode === "helm" ? ["helm"] : ["helm", "kind", "kubectl"]) {
  const source = checkedAsset(name, lock.tools[name]);
  const path = join(directory, name);
  if (name === "helm") {
    run("tar", ["-xzf", source, "-C", directory, "--strip-components=1", "linux-amd64/helm"]);
  } else copyFileSync(source, path);
  chmodSync(path, 0o700);
}

appendFileSync(output, directory + "\n");
