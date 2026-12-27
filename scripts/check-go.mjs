import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const cwd = "apps/analytics";
const changed = execFileSync("gofmt", ["-l", "."], { cwd, encoding: "utf8" }).trim();

assert(!changed, `gofmt: ${changed}`);
execFileSync("go", ["vet", "-mod=readonly", "./..."], { cwd, stdio: "inherit" });
execFileSync("go", ["test", "-mod=readonly", "-count=1", "./..."], { cwd, stdio: "inherit" });
