import assert from "node:assert/strict";
import { open } from "../scripts/cluster.mjs";
import { sha } from "../scripts/local.mjs";
import { base } from "../scripts/release.mjs";
import { running, until } from "./support.mjs";

const [key, path, hash] = process.argv.slice(2);
const c = open(key);

assert(c.s.disposable && c.s.mode === "helm" && c.s.profile === "core");
assert.match(path, /^\/_next\/static\/chunks\/[^?#]+\.js$/);
const overlap = () => new Set(running(c, "web").map((p) => p.spec.containers[0].image)).size === 2;

await until(
  "пересечение сборок web",
  async () => {
    if (!overlap()) return false;

    const response = await fetch(base(c) + path, {
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });

    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /javascript/);
    assert.equal(sha(Buffer.from(await response.arrayBuffer())), hash);

    return overlap();
  },
  240,
  350,
);
console.log("Два готовых образа web: JS доступен через Traefik");
