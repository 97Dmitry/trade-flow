import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { open } from "../scripts/cluster.mjs";
import { run, sha } from "../scripts/local.mjs";
import { until } from "./support.mjs";

const [key, tag] = process.argv.slice(2);
const c = open(key);

assert(c.s.disposable && c.s.mode === "helm" && c.s.profile === "core");
assert.match(tag, new RegExp(`^tf-${c.s.id}-[a-f0-9]{12}$`));
const image = `tradeflow-cli:${tag}`;
let pod;

await until(
  "остановка тестовой миграции",
  async () => {
    const candidate = c
      .get("pods", "-l", "app=migrate")
      .items.find(
        (p) =>
          p.status.phase === "Running" &&
          p.spec.containers.some((v) => v.name === "schema" && v.image === image),
      );
    if (!candidate) return false;

    const job = c.get("job", "schema-migrate");

    assert(
      candidate.metadata.ownerReferences.some(
        (o) => o.kind === "Job" && o.uid === job.metadata.uid,
      ),
    );
    const log = c.kube(["logs", candidate.metadata.name, "-c", "schema"], { quiet: true });
    if (!log.includes("TF_WAIT_FOR_STATUS")) return false;
    pod = candidate;

    return true;
  },
  360,
  750,
);

try {
  const { transition, release } = open(key).s;

  assert.equal(transition.candidate.tag, tag);
  const digest = () => sha(readFileSync(join(c.dir, "state.json")));
  const before = digest();

  for (let i = 0; i < 2; i++) {
    const current = JSON.parse(
      run(process.execPath, ["deploy/scripts/manage.mjs", "status"], {
        env: { TF_KIND: key },
        quiet: true,
      }),
    );

    assert.deepEqual(current.helm, {
      status: "pending-upgrade",
      revision: release.revision + 1,
      tag,
    });
    assert.deepEqual(current.accepted, { tag: release.tag, revision: release.revision });
    assert.equal(current.recovery.id, transition.id);
    assert.equal(current.recovery.action, "deploy");
    assert.equal(current.recovery.candidate, tag);
    assert.equal(current.recovery.target, release.tag);
    assert.equal(digest(), before);
  }
} finally {
  c.guard();
  assert.equal(c.get("pod", pod.metadata.name).metadata.uid, pod.metadata.uid);
  c.kube([
    "exec",
    pod.metadata.name,
    "-c",
    "schema",
    "--",
    "node",
    "-e",
    "process.kill(1,'SIGUSR2')",
  ]);
}
