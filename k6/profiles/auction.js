import http from 'k6/http';
import { sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const { profile, accounts, ids } = JSON.parse(open('/run/fixture/data.json'));
const url = 'http://proxy:8080/api/v1/auctions';
const read = profile === 'catalog',
  spread = profile === 'various';
const metrics = {
  duration: new Trend('observed_ms', true),
  accepted: new Trend('accepted_ms', true),
  start: new Trend('start_epoch_ms'),
  attempts: new Counter('attempts'),
  success: new Counter('successes'),
  timeout: new Counter('timeouts'),
  server: new Counter('server_failures'),
  unexpected: new Counter('unexpected'),
};
export const options = {
  scenarios: {
    auction: read
      ? { executor: 'constant-vus', vus: accounts.length, duration: '210s' }
      : {
          executor: 'per-vu-iterations',
          vus: accounts.length,
          iterations: spread ? 60 : 1,
          maxDuration: spread ? '210s' : '20s',
        },
  },
  summaryTrendStats: ['min', 'med', 'p(95)', 'p(99)', 'max'],
  systemTags: ['status', 'method', 'name', 'error_code'],
  thresholds: { unexpected: ['count==0'] },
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
    'X-Organization-Id': org,
    Origin: __ENV.TEST_ORIGIN,
  };
  const params = {
    headers,
    timeout: '10s',
    redirects: 0,
    tags: { name: read ? 'catalog' : 'bid' },
  };
  let response;
  if (read) {
    const warmup = Date.now() - started < 30000;
    const path =
      (i + __ITER) % 2
        ? `/${ids[(__ITER + i) % ids.length]}`
        : __ITER % 5 === 0
          ? `?q=${encodeURIComponent('осциллограф')}`
          : '';
    response = http.get(url + path, params);
    sleep(1);
    if (warmup) return;
  } else {
    const index = spread
      ? (i + 50 * (__ITER % 2) + Math.floor(__ITER / 2)) % 100
      : profile === 'hot'
        ? 0
        : i;
    const amountMinor = String(100000n + 100n * BigInt(__ITER));
    headers['X-CSRF-Token'] = csrfToken;
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = crypto.randomUUID();
    metrics.start.add(Date.now());
    response = http.post(`${url}/${ids[index]}/bids`, JSON.stringify({ amountMinor }), params);
  }
  const { status, timings } = response;
  metrics.attempts.add(1);
  metrics.duration.add(timings.duration);
  metrics.server.add(status >= 500 ? 1 : 0);
  metrics.timeout.add(response.error_code === 1050 ? 1 : 0);
  const ok = status === (read ? 200 : 201);
  metrics.success.add(ok ? 1 : 0);
  if (ok) metrics.accepted.add(timings.duration);
  metrics.unexpected.add(
    ok || (profile === 'hot' && status === 409 && response.json('code') === 'BID_TOO_LOW') ? 0 : 1,
  );
  if (spread) {
    const remaining = started + interval * (__ITER + 1) - Date.now();
    if (remaining > 0) sleep(remaining / 1000);
  }
}

export function handleSummary({ metrics: m, state }) {
  const value = (key) => m[key]?.values ?? {};
  const count = (key) => value(key).count ?? 0;
  const times = value('start_epoch_ms');
  const result = {
    profile,
    attempts: count('attempts'),
    success: count('successes'),
    duration: value('observed_ms'),
    accepted: value('accepted_ms'),
    errors: count('unexpected'),
    server: count('server_failures'),
    timeouts: count('timeouts'),
    dropped: count('dropped_iterations'),
    spreadMs: read ? undefined : times.max - times.min,
    elapsedMs: state.testRunDurationMs,
    iterations: count('iterations'),
  };
  return { stdout: JSON.stringify(result) + '\n' };
}
