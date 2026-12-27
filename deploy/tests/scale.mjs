import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { base } from "../scripts/release.mjs";
import { demo } from "../scripts/jobs.mjs";
import { report } from "../scripts/report.mjs";
import { until } from "./support.mjs";
import { independentSeries, targetsForPods } from "./network.mjs";

const roles = ["api", "web"];

function sizes(c) {
  const current = c.get("hpa").items;
  const deployments = c.get("deployments", "-l", "tradeflow.local/tier=application").items;

  assert.deepEqual(current.map((x) => x.metadata.name).sort(), roles);

  return Object.fromEntries(
    current.map((h) => {
      const role = h.metadata.name;

      assert.equal(h.spec.minReplicas, 1);
      assert.equal(h.spec.maxReplicas, 2);
      assert.equal(h.spec.metrics[0].resource.target.averageUtilization, 65);
      const deployment = deployments.find((d) => d.metadata.name === role);
      const cpu = h.status.currentMetrics?.find((m) => m.resource?.name === "cpu")?.resource.current
        .averageUtilization;

      return [
        role,
        { ready: deployment.status.readyReplicas ?? 0, desired: h.status.desiredReplicas, cpu },
      ];
    }),
  );
}

async function login(c) {
  const { accounts, password } = await demo(c);
  const { email, orgId } = accounts[1];
  const response = await fetch(base(c) + "/api/v1/auth/login", {
    method: "POST",
    redirect: "error",
    headers: { Origin: base(c), "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });

  assert.equal(response.status, 200);
  await response.body.cancel();

  return { Cookie: response.headers.get("set-cookie").split(";")[0], "X-Organization-Id": orgId };
}

// KUBE-05. Предел одновременных чтений задан независимо от скорости ответа.
// Изменяем только частоту клиентских запросов, масштабом управляет HPA.
export async function scale(c, session) {
  assert(c.s.disposable && !c.s.staging && !c.s.paused);
  const headers = session ?? (await login(c));
  const paths = {
    web: "/market?org=" + encodeURIComponent(headers["X-Organization-Id"]),
    api: "/api/v1/auctions?limit=10",
  };
  const observe = (n, label) =>
    until(
      label,
      () => {
        const s = sizes(c);

        return (
          roles.every(
            (r) => s[r].ready === n && s[r].desired === n && Number.isInteger(s[r].cpu),
          ) && s
        );
      },
      210,
      4500,
    );
  const initial = await observe(1, "HPA на нижней границе");
  const original = await targetsForPods(c, 1);
  const hits = { web: 0, api: 0 };
  const usage = { web: 0, api: 0 };
  let stop = false;
  const start = performance.now();

  async function traffic(role) {
    while (!stop && performance.now() - start < 160000) {
      const response = await fetch(base(c) + paths[role], {
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });

      assert.equal(response.status, 200, role);
      await response.arrayBuffer();
      hits[role]++;
      await delay(20);
    }
  }

  let error;
  const load = Array.from({ length: 10 }, (_, i) =>
    traffic(i < 4 ? "web" : "api").catch((e) => {
      error = e;
      stop = true;
    }),
  );
  let high, peak;

  try {
    high = await until(
      "оба HPA подняли по две готовые реплики",
      () => {
        if (error) throw error;

        const s = sizes(c);
        for (const r of roles) usage[r] = Math.max(usage[r], s[r].cpu ?? 0);

        return roles.every((r) => s[r].ready === 2 && s[r].desired === 2) && s;
      },
      155,
      3000,
    );
    assert(roles.every((r) => hits[r] > 0 && usage[r] > 65));
    peak = await targetsForPods(c, 2);
    await independentSeries(c, peak.api);
    console.log(
      JSON.stringify({
        initial,
        high,
        usage,
        hits,
        loadSeconds: Math.round((performance.now() - start) / 1000),
      }),
    );
  } finally {
    stop = true;
    await Promise.all(load);
  }

  if (error) throw error;
  report(c, "scaled");
  const cooldown = performance.now();
  const low = await observe(1, "HPA после снятия нагрузки");
  const remaining = await targetsForPods(c, 1);

  assert(peak.api.some((x) => x.uid === remaining.api[0].uid));
  const old = remaining.api[0];

  c.kube(["delete", "pod", old.name, "--wait=false"]);
  await until(
    "Новая реплика API",
    () => !c.get("pods", "-l", "app=api").items.some((p) => p.metadata.uid === old.uid),
    65,
  );
  const replacement = await targetsForPods(c, 1);

  assert.notEqual(replacement.api[0].uid, old.uid);
  console.log(
    JSON.stringify({
      apiTargets: [original, peak, remaining, replacement].map((x) => x.api.length),
      replaced: true,
    }),
  );

  console.log(
    JSON.stringify({ low, cooldownSeconds: Math.round((performance.now() - cooldown) / 1000) }),
  );
  console.log("TF-CHECK deploy/tests/scale.mjs#scale");
}
