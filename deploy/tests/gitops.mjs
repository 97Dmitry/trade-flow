import assert from "node:assert/strict";
import { open } from "../scripts/cluster.mjs";
import {
  application,
  gitops,
  pauseGit,
  refresh,
  revertGit,
  sync,
  updateGit,
} from "../scripts/gitops.mjs";
import { applications, smoke } from "../scripts/release.mjs";
import { report } from "../scripts/report.mjs";
import { history, inspectDb, isolated, preserved, until } from "./support.mjs";

const worker = (c) => c.get("deployment", "worker");
const rollout = (c) => worker(c).spec.template.metadata.annotations["tradeflow.local/rollout"];
const hashes = (c) =>
  inspectDb(
    c,
    `
      SELECT
        json_build_object(
          'ledger',
          (
            SELECT
              md5(
                string_agg(
                  to_jsonb(t)::text,
                  ','
                  ORDER BY id
                )
              )
            FROM journal_transactions t
          ),
          'lines',
          (
            SELECT
              md5(
                string_agg(
                  to_jsonb(e)::text,
                  ','
                  ORDER BY transaction_id, line_no
                )
              )
            FROM journal_entries e
          ),
          'balances',
          (
            SELECT
              md5(
                string_agg(
                  to_jsonb(w)::text,
                  ','
                  ORDER BY org_id
                )
              )
            FROM wallets w
          )
        );
    `,
  );

// KUBE-09. Меняем только контролируемое поле в тестовом Deployment.
export async function gitopsRound(c) {
  c.guard();
  assert(c.s.disposable && c.s.mode === "gitops" && c.s.profile === "core");
  const first = await gitops(c);

  assert.throws(() => applications(c, first));
  assert.deepEqual(
    JSON.parse(c.helm(["list", "-o", "json"])).map((r) => r.name),
    ["local-data"],
  );
  const hooks = () => ["schema-migrate", "check-ready"].map((n) => c.get("job", n).metadata.uid);
  const initial = hooks();

  await sync(c, first.revision);
  assert(
    hooks().every((id, i) => id !== initial[i]),
    "При повторной синхронизации не выполнялись Job",
  );
  const before = await history(c);
  const sale = await smoke(c);
  const changed = await updateGit(c, { ...first, rollout: "verified-update" });

  assert.notEqual(changed.revision, first.revision);
  assert.equal(rollout(c), "verified-update");
  const deployment = worker(c);
  const previous = deployment.spec.revisionHistoryLimit;

  assert.equal(previous, 3);
  c.kube([
    "patch",
    "deployment",
    "worker",
    "--type=merge",
    "-p",
    JSON.stringify({
      metadata: { resourceVersion: deployment.metadata.resourceVersion },
      spec: { revisionHistoryLimit: 2 },
    }),
  ]);
  assert.equal(worker(c).spec.revisionHistoryLimit, 2);
  refresh(c);
  await until(
    "Argo CD заметил дрейф worker",
    () => {
      const { status } = application(c);

      return (
        status.sync.status === "OutOfSync" &&
        status.resources.some(
          (r) => r.kind === "Deployment" && r.name === "worker" && r.status === "OutOfSync",
        )
      );
    },
    75,
  );
  console.log("Argo CD: OutOfSync (worker)");
  await sync(c, changed.revision);
  assert.equal(worker(c).spec.revisionHistoryLimit, previous);
  const closed = await until(
    "Один SETTLE до revert",
    async () => {
      const h = await history(c);

      return h.settlements === before.settlements + 1 && h;
    },
    160,
    6000,
  );

  assert.equal(closed.bids, before.bids + 2);
  const financial = await hashes(c);

  await pauseGit(c);
  assert.equal(c.s.paused, true);
  assert.equal(c.s.previous?.revision, first.revision);
  await until(
    "Остановка PostgreSQL перед повторным запуском",
    () => !c.get("pods", "-l", "app=postgres").items.length,
    90,
  );
  const resumed = await gitops(c);

  assert.notEqual(resumed.revision, changed.revision);
  assert.equal(rollout(c), "verified-update");
  assert.equal(c.s.previous.revision, first.revision);
  const rolled = await revertGit(c);
  const commits = [first.revision, changed.revision, resumed.revision, rolled.revision];

  assert.equal(new Set(commits).size, 4);
  assert.equal(rollout(c), first.rollout);
  preserved(closed, await history(c));
  assert.deepEqual(await hashes(c), financial);
  assert.equal(application(c).status.sync.status, "Synced");
  report(c, "revert");
  console.log(
    JSON.stringify({
      auctionId: sale.auctionId,
      commits,
      drift: "OutOfSync",
      restored: "Synced",
      settlements: closed.settlements,
      ledger: true,
    }),
  );
  console.log("TF-CHECK deploy/tests/gitops.mjs#gitopsRound");
}

if (import.meta.main) {
  if (process.argv.length === 3 && process.argv[2] === "--existing" && process.env.TF_KIND)
    await gitopsRound(open());
  else {
    assert.equal(process.argv.length, 2);
    await isolated("core", { mode: "gitops" }, gitopsRound);
  }
}
