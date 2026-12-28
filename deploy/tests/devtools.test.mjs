import assert from "node:assert/strict";
import test from "node:test";
import { parseArgs } from "../scripts/cluster.mjs";
import { budget, documents, render } from "../scripts/render.mjs";

function devtoolsBudget() {
  const plain = budget({ profile: "full" });
  const active = budget({ profile: "full", devtools: true });

  assert.equal(active.pg.app, plain.pg.app + 10);
  assert(active.required.memoryMiB > plain.required.memoryMiB);
  console.log("TF-CHECK deploy/tests/devtools.test.mjs#devtoolsBudget");
}

test("DEV-01: бюджет включает отдельный пул PostgreSQL для ботов и выдачи", devtoolsBudget);

function devtoolsFlag() {
  for (const command of ["up", "budget", "deploy"]) {
    assert(!parseArgs([command]).devtools);
    assert.equal(parseArgs([command, "--devtools"]).devtools, true);
  }

  for (const args of [["budget", "--gitops"], ["up", "--staging"], ["gitops"], ["status"]])
    assert.throws(() => parseArgs([...args, "--devtools"]));
  console.log("TF-CHECK deploy/tests/devtools.test.mjs#devtoolsFlag");
}

test("DEV-01: только явный локальный флаг включает DevTools", devtoolsFlag);

function devtoolsResources() {
  for (const devtools of [false, true]) {
    const resources = documents(
      render("tradeflow", { profile: "full", observability: true, devtools }),
    );
    const roles = resources.filter((item) => item.kind === "Deployment");
    const worker = roles.find((r) => r.metadata.name === "devtools");
    const web = roles.find((r) => r.metadata.name === "web");
    const enabled = web.spec.template.spec.containers[0].env.some(
      (v) => v.name === "DEVTOOLS_ENABLED" && v.value === "true",
    );

    assert.equal(enabled, devtools);
    assert.equal(!!worker, devtools);
    const routes = resources
      .filter((r) => r.kind === "Ingress")
      .flatMap((r) => r.spec.rules.flatMap((rule) => rule.http.paths));
    const path = routes.find((r) => r.path === "/socket.io/devtools");
    const policies = resources.filter((r) => r.kind === "NetworkPolicy");
    const incoming = policies.find((r) => r.metadata.name === "receive-devtools-3003");
    const outgoing = policies.filter((r) =>
      r.spec.podSelector.matchExpressions?.some((e) => e.values.includes("devtools")),
    );

    assert.equal(!!path, devtools);
    assert.equal(!!incoming, devtools);
    assert.deepEqual(
      outgoing.map((r) => r.metadata.name),
      devtools ? ["to-postgres-5432"] : [],
    );
    if (!worker) continue;
    assert.deepEqual(incoming.spec.ingress[0].from[0].podSelector.matchExpressions[0].values, [
      "edge",
    ]);
    assert.equal(worker.spec.replicas, 1);
    assert.equal(worker.spec.strategy.type, "Recreate");
    assert.match(worker.spec.template.spec.containers[0].image, /^tradeflow-cli:/);
    assert.equal(path.backend.service.port.number, 3003);
    assert(
      !resources.some(
        (r) => r.kind === "HorizontalPodAutoscaler" && r.metadata.name === "devtools",
      ),
    );
  }

  console.log("TF-CHECK deploy/tests/devtools.test.mjs#devtoolsResources");
}

test("DEV-01: CLI, WebSocket и видимость панели управляются вместе", devtoolsResources);
