import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';

const profiles = ['hot', 'closing', 'catalog', 'various'];
const requested = process.argv.slice(2);
assert(
  requested.every((p) => profiles.includes(p)),
  'Expected hot, closing, catalog or various',
);
const project = `tf_load_${randomBytes(8).toString('hex')}`;
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  PROXY_PORT: String(20000 + (randomBytes(2).readUInt16BE() % 10000)),
  APP_DB_PASSWORD: randomBytes(24).toString('hex'),
  POSTGRES_PASSWORD: randomBytes(24).toString('hex'),
  TEST_DATABASE: `tf_test_${randomBytes(8).toString('hex')}`,
};
const compose = [
  'compose',
  '--env-file',
  '/dev/null',
  '-p',
  project,
  '-f',
  'infra/docker-compose.yml',
  '-f',
  'infra/load.yml',
];

// Никаких учётных данных в аргументах процесса, отчёте k6 и в исключениях.
function docker(args, input, allowFailure = false) {
  const result = spawnSync('docker', args, {
    env,
    input,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && !allowFailure)
    throw new Error(`docker ${args.at(-1)} failed (${result.status})`);
  return result;
}
const run = (...args) => docker([...compose, ...args]).stdout;
assert(
  docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']).stdout.startsWith(
    'unix://',
  ),
);
function timings() {
  const locks = [],
    codes = {};
  for (const line of run('logs', '--no-color', '--no-log-prefix', 'api').split('\n')) {
    if (!line.startsWith('{')) continue;
    const { operation, lockMs, code, status } = JSON.parse(line);
    if (!operation?.endsWith('/bids')) continue;
    if (typeof lockMs === 'number') locks.push(lockMs);
    const label = code ? `${status} ${code}` : String(status);
    codes[label] = (codes[label] ?? 0) + 1;
  }
  locks.sort((a, b) => a - b);
  const percentile = (p) => locks[Math.ceil(locks.length * p) - 1];
  return {
    codes,
    lockMs: {
      count: locks.length,
      p50: percentile(0.5),
      p95: percentile(0.95),
      p99: percentile(0.99),
    },
  };
}

const once = ['run', '--rm', '-T', '--no-deps'];
try {
  run('build', 'api', 'worker', 'migrate', 'web');
  for (const profile of requested.length ? requested : profiles) {
    console.log(`Профиль ${profile}`);
    run(
      'up',
      '--wait',
      '--wait-timeout',
      '120',
      '-d',
      '--scale',
      profile === 'closing' ? 'worker=2' : 'worker=1',
    );
    const fixture = run(...once, 'fixture', 'seed', profile);
    const load = docker([...compose, ...once, 'k6'], fixture, true);
    const report = JSON.parse(load.stdout);
    const state = JSON.parse(run(...once, 'fixture', 'verify', profile));
    const application = profile === 'catalog' ? {} : timings();
    const result = { report, state, application };
    mkdirSync('artifacts', { recursive: true });
    writeFileSync(`artifacts/load-${profile}.json`, JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
    assert.equal(load.status, 0);
    if (profile === 'catalog') {
      const { pool, warmupRequests, warmupErrors, byKind, uniqueCards, repeatRate } =
        report.catalog;
      assert.equal(pool, 10000);
      assert.equal(pool, state.auctions);
      assert(report.elapsedMs >= 210000 && warmupRequests > 0);
      assert.equal(warmupErrors, 0);
      let total = 0;
      for (const kind of ['list', 'search', 'card']) {
        const { requests, errors, p50, p95, p99 } = byKind[kind];
        assert(requests > 0 && [p50, p95, p99].every(Number.isFinite));
        assert.equal(errors, 0);
        total += requests;
      }
      assert.equal(total, report.attempts);
      assert(uniqueCards > 100 && uniqueCards <= Math.min(pool, byKind.card.requests));
      assert.equal(repeatRate, (byKind.card.requests - uniqueCards) / byKind.card.requests);
    } else assert.equal(report.attempts, { various: 3000, closing: 50, hot: 100 }[profile]);
    assert.equal(report.dropped + report.errors + report.timeouts + report.incomplete, 0);
    if (profile !== 'catalog') {
      assert.equal(report.success, state.bids);
      assert.equal(application.lockMs.count, report.attempts);
    }
    run('down', '--volumes');
  }
} finally {
  run('down', '--volumes', '--rmi', 'local');
}
