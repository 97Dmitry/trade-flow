import assert from "node:assert/strict";
import { open } from "../scripts/cluster.mjs";
import { up } from "../scripts/release.mjs";
import { report } from "../scripts/report.mjs";
import { isolated, history, preserved } from "./support.mjs";
import { originCheck, edgeRound } from "./edge.mjs";
import { network, telemetry, roleFailure } from "./network.mjs";
import { promtool } from "./promtool.mjs";
import { monitoringUpgrade } from "./monitoring.mjs";
import { statistics, rolling } from "./rolling.mjs";
import { resumeWithData } from "./resume.mjs";
import { scale } from "./scale.mjs";
import { upgrade } from "./upgrade.mjs";
import { discrepancy } from "./discrepancy.mjs";

async function trade(c) {
  await statistics(c);
  const sale = await edgeRound(c);

  await rolling(c, sale);

  return sale;
}

// KUBE-02: учитываем закрытие и сохранённые интервалы плановой сверки.
async function coldStart(c) {
  assert(!c.s.release);
  assert.equal(c.get("pvc").items.length, 0);
  await up(c);
  assert.equal(c.s.release.revision, 1);
  promtool();
  report(c, "startup");
  const empty = await history(c);

  assert.equal(empty.bids, 0);
  assert.equal(empty.deals.length, 0);
  await network(c);
  await originCheck(c);
  const sale = await trade(c);

  await telemetry(c);
  await scale(c, sale.session);
  await monitoringUpgrade(c);
  await roleFailure(c);
  const before = await history(c);

  assert.equal(before.bids, 2);
  assert.equal(before.settlements, 1);
  await up(c);
  assert(c.s.release.revision > 1);
  preserved(before, await history(c));
  console.log(
    JSON.stringify({
      revision: c.s.release.revision,
      preservedChecks: before.checks.length,
      deals: before.deals.length,
      settle: before.settlements,
    }),
  );
  console.log("TF-CHECK deploy/tests/core.mjs#coldStart");
  await resumeWithData(c);
  await discrepancy(c);
  await upgrade(c, sale.session, sale.foreign);
  report(c, "rollback");
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.length) return isolated("core", { observability: true }, coldStart);

  const cases = {
    network,
    origin: originCheck,
    edge: trade,
    monitor: telemetry,
    scale,
    upgrade,
    discrepancy,
  };

  assert(
    args.length === 2 &&
      args[0] === "--case" &&
      Object.hasOwn(cases, args[1]) &&
      process.env.TF_KIND,
  );
  const c = open(process.env.TF_KIND);

  assert(
    c.s.disposable &&
      c.s.mode === "helm" &&
      c.s.profile === "core" &&
      c.s.observability &&
      !c.s.paused,
  );
  await cases[args[1]](c);
}

await main();
