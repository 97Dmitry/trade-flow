import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

async function eventually(check) {
  const until = Date.now() + 45000;

  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > until) throw error;
      await delay(1200);
    }
  }
}

export async function verifyTelemetry(base, compose, env) {
  const { accounts, auctionId, password } = JSON.parse(
    compose("run", "--rm", "--no-deps", "tools", "demo:round"),
  );

  async function post(url, body, headers = {}, status = 200) {
    const response = await fetch(`${base}/api/v1${url}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base, ...headers },
      body: JSON.stringify(body),
    });

    assert.equal(response.status, status, url);

    return response;
  }

  async function session({ email, orgId }) {
    const res = await post("/auth/login", { email, password });

    return {
      Cookie: res.headers.get("set-cookie").split(";")[0],
      "X-CSRF-Token": (await res.json()).csrfToken,
      "X-Organization-Id": orgId,
      "Idempotency-Key": randomUUID(),
    };
  }

  const [seller, buyer] = await Promise.all(accounts.slice(0, 2).map(session));

  await post(`/auctions/${auctionId}/publish`, { expectedVersion: 1 }, seller);
  const requestId = (
    await post(`/auctions/${auctionId}/bids`, { amountMinor: "10000000" }, buyer, 201)
  ).headers.get("x-request-id");

  assert.ok(requestId);
  const hidden = await fetch(base + "/api/v1/metrics", {
    headers: { authorization: `Bearer ${env.METRICS_TOKEN}` },
  });

  assert.equal(hidden.status, 404);

  const grafana = async (path) => {
    const res = await fetch(`http://127.0.0.1:${env.GRAFANA_PORT}/api/${path}`, {
      headers: {
        authorization: `Basic ${Buffer.from("admin:" + env.GRAFANA_PASSWORD).toString("base64")}`,
      },
      signal: AbortSignal.timeout(3000),
    });

    assert.equal(res.status, 200, path);

    return res.json();
  };

  await eventually(async () => {
    const { dashboard } = await grafana("dashboards/uid/tradeflow");

    assert.equal(dashboard.panels.length, 8);
    const query = async (expr) =>
      (
        await grafana(
          "datasources/proxy/uid/tf-prom/api/v1/query?query=" + encodeURIComponent(expr),
        )
      ).data.result;

    assert.equal((await query("up == 1")).length, 2);
    assert.equal((await query('tf_bid_seconds_count{job="tradeflow-api"}'))[0]?.value[1], "1");
    assert.equal((await query("tf_ledger_discrepancies == 0")).length, 4);
    for (const panel of dashboard.panels)
      for (const target of panel.targets) await query(target.expr);
  });
  console.log(
    "Grafana: 8 панелей, запросы PromQL выполнены; API и worker доступны для Prometheus.",
  );
  await eventually(async () => {
    const logs = compose("logs", "--no-log-prefix", "api", "worker");
    for (const secret of [password, buyer.Cookie, buyer["X-CSRF-Token"], env.METRICS_TOKEN])
      assert.ok(!logs.includes(secret));
    const entries = logs
      .split("\n")
      .filter((line) => line.startsWith("{") && line.includes(requestId))
      .map((line) => JSON.parse(line));
    const bid = entries.find((x) => x.operation.endsWith("/bids"));

    assert.ok(bid?.traceId);
    assert.equal(
      entries.filter(
        (x) => x.operation === "outbox.publish" && x.traceId === bid.traceId && x.outcome === "ok",
      ).length,
      2,
    );
    const { data } = await grafana("datasources/proxy/uid/tf-jaeger/api/traces/" + bid.traceId);
    const { spans, processes } = data[0];
    const origin = spans.find((s) => s.operationName === bid.operation);

    assert.equal(processes[origin.processID].serviceName, "tradeflow-api");
    const publications = spans.filter(
      (s) =>
        s.operationName === "outbox.publish" &&
        processes[s.processID].serviceName === "tradeflow-worker" &&
        s.references.some((ref) => ref.spanID === origin.spanID),
    );

    assert.equal(publications.length, 2);
  });
  console.log("Jaeger: ставка и обе дочерние публикации найдены в одной трассировке.");
}
