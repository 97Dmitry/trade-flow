import http from "k6/http";
import exec from "k6/execution";
import { sleep } from "k6";
import { Counter, Trend } from "k6/metrics";
import { createCatalogSelector } from "../lib/catalog-selection.mjs";

const { profile, accounts, ids } = JSON.parse(open("/run/fixture/data.json"));
const url = "http://proxy:8080/api/v1/auctions";
const read = profile === "catalog",
  spread = profile === "various";
const seed = 438;
const kinds = ["list", "search", "card"];
const series = {};

if (read) {
  for (const kind of kinds) {
    series[kind] = {
      requests: new Counter(`${kind}_requests`),
      errors: new Counter(`${kind}_errors`),
      duration: new Trend(`${kind}_ms`, true),
    };
  }
}

const seen = new Set();
let select;
const metrics = {
  unique: new Counter("unique_cards"),
  warmup: new Counter("warmup_requests"),
  warmupErrors: new Counter("warmup_errors"),
  launched: new Counter("launched"),
  conflict: new Counter("status_409"),
  rejected: new Counter("status_422"),
  limited: new Counter("status_429"),
  unavailable: new Counter("status_503"),
  duration: new Trend("observed_ms", true),
  accepted: new Trend("accepted_ms", true),
  start: new Trend("start_epoch_ms"),
  attempts: new Counter("attempts"),
  success: new Counter("successes"),
  timeout: new Counter("timeouts"),
  server: new Counter("server_failures"),
  unexpected: new Counter("unexpected"),
};
export const options = {
  scenarios: {
    auction: read
      ? { executor: "constant-vus", vus: accounts.length, duration: "210s" }
      : {
          executor: "per-vu-iterations",
          vus: accounts.length,
          iterations: spread ? 60 : 1,
          maxDuration: spread ? "210s" : "20s",
        },
  },
  summaryTrendStats: ["min", "med", "p(95)", "p(99)", "max"],
  systemTags: ["status", "method", "name", "error_code"],
  thresholds: { unexpected: ["count==0"] },
};

let started;

export default function () {
  const i = __VU - 1,
    { org, token, csrfToken } = accounts[i];
  const interval = 3000;

  started ??= Date.now();
  const wait = started + interval * __ITER - Date.now();
  if (spread && wait > 0) sleep(wait / 1000);

  const headers = {
    Cookie: `tf_demo_session=${token}`,
    "X-Organization-Id": org,
    Origin: __ENV.TEST_ORIGIN,
  };
  const params = {
    headers,
    timeout: "10s",
    redirects: 0,
    tags: { name: read ? "catalog" : "bid" },
  };
  let response, cardId;

  if (read) {
    select ??= createCatalogSelector(ids, i, accounts.length, seed);
    const { kind, id } = select(__ITER);
    const warmup = Date.now() - exec.scenario.startTime < 30000;
    const path =
      kind === "card"
        ? `/${id}`
        : kind === "search"
          ? `?q=${encodeURIComponent("осциллограф")}`
          : "";

    params.tags.name = warmup ? "warmup" : kind;
    if (!warmup) metrics.launched.add(1);
    response = http.get(url + path, params);

    if (warmup) {
      metrics.warmup.add(1);
      metrics.warmupErrors.add(response.status !== 200 ? 1 : 0);
      sleep(1);

      return;
    }

    series[kind].requests.add(1);
    series[kind].errors.add(response.status !== 200 ? 1 : 0);
    series[kind].duration.add(response.timings.duration);
    cardId = id;
  } else {
    const index = spread
      ? (i + 50 * (__ITER % 2) + Math.floor(__ITER / 2)) % 100
      : profile === "hot"
        ? 0
        : i;
    const amountMinor = String(100000n + 100n * BigInt(__ITER));

    headers["X-CSRF-Token"] = csrfToken;
    headers["Content-Type"] = "application/json";
    headers["Idempotency-Key"] = crypto.randomUUID();
    metrics.start.add(Date.now());
    metrics.launched.add(1);
    response = http.post(`${url}/${ids[index]}/bids`, JSON.stringify({ amountMinor }), params);
  }

  const { status, timings } = response;

  metrics.attempts.add(1);
  metrics.duration.add(timings.duration);
  metrics.server.add(status >= 500 ? 1 : 0);
  metrics.conflict.add(status === 409 ? 1 : 0);
  metrics.rejected.add(status === 422 ? 1 : 0);
  metrics.limited.add(status === 429 ? 1 : 0);
  metrics.unavailable.add(status === 503 ? 1 : 0);
  metrics.timeout.add(response.error_code === 1050 ? 1 : 0);
  const ok = status === (read ? 200 : 201);

  metrics.success.add(ok ? 1 : 0);
  if (ok) metrics.accepted.add(timings.duration);

  if (ok && cardId !== undefined && !seen.has(cardId)) {
    seen.add(cardId);
    metrics.unique.add(1);
  }

  metrics.unexpected.add(
    ok || (profile === "hot" && status === 409 && response.json("code") === "BID_TOO_LOW") ? 0 : 1,
  );
  if (read) sleep(1);

  if (spread) {
    const remaining = started + interval * (__ITER + 1) - Date.now();
    if (remaining > 0) sleep(remaining / 1000);
  }
}

export function handleSummary({ metrics: m, state }) {
  const value = (key) => m[key]?.values ?? {};
  const count = (key) => value(key).count ?? 0;
  const times = value("start_epoch_ms");
  const result = {
    profile,
    attempts: count("attempts"),
    success: count("successes"),
    duration: value("observed_ms"),
    accepted: value("accepted_ms"),
    errors: count("unexpected"),
    incomplete: count("launched") - count("attempts"),
    status409: count("status_409"),
    status422: count("status_422"),
    status429: count("status_429"),
    status503: count("status_503"),
    server: count("server_failures"),
    timeouts: count("timeouts"),
    dropped: count("dropped_iterations"),
    spreadMs: read ? undefined : times.max - times.min,
    elapsedMs: state.testRunDurationMs,
    iterations: count("iterations"),
  };

  if (read) {
    const byKind = {};

    for (const kind of kinds) {
      const t = value(`${kind}_ms`);

      byKind[kind] = {
        requests: count(`${kind}_requests`),
        errors: count(`${kind}_errors`),
        p50: t.med ?? null,
        p95: t["p(95)"] ?? null,
        p99: t["p(99)"] ?? null,
      };
    }

    const reads = byKind.card.requests - byKind.card.errors;
    const uniqueCards = count("unique_cards");

    result.catalog = {
      seed,
      pool: ids.length,
      warmupSeconds: 30,
      warmupRequests: count("warmup_requests"),
      warmupErrors: count("warmup_errors"),
      measurementSeconds: 180,
      rps: result.attempts / 180,
      serverRate: result.attempts ? result.server / result.attempts : null,
      byKind,
      uniqueCards,
      repeatRate: reads ? (reads - uniqueCards) / reads : null,
    };
  }

  return { stdout: JSON.stringify(result) + "\n" };
}
