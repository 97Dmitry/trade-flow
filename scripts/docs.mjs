import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const read = (file) => readFileSync(file, 'utf8');
const matrix = 'docs/TRACEABILITY.md';
const source = read('docs/TradeFlow-Spec.md');
const rules = [
  ...source.matchAll(/^(?:- (FIN-\d{2})\. (.+)|\| ([A-Z]+-\d{2}) \| (.+?) \| (.+?) \|)$/gm),
];
const areas = {
  FIN: 'apps/api/src/ledger',
  AUTH: 'apps/api/src/auth',
  LOT: 'apps/api/src/auction',
  BID: 'apps/api/src/auction/services/bid.service.ts',
  IDEM: 'apps/api/src/core/services/idempotency.service.ts',
  RACE: 'apps/api/src/auction',
  FAIL: 'apps/api/src/auction',
  LIVE: 'apps/api/src/realtime',
  UI: 'apps/web/app',
  REP: 'apps/api/src/reports',
  OPS: 'infra/docker-compose.yml',
};
// Полное покрытие требует именованного сценария и записи о прогоне.
const evidence = {
  'REP-01': { test: 'apps/api/test/reports.cjs', command: 'pnpm test:integration', run: 'R10' },
  'FAIL-02': {
    test: 'apps/api/test/restart-worker.cjs',
    command: 'pnpm test:integration',
    run: 'R08',
  },
  ...Object.fromEntries(
    ['FIN-01', 'FIN-06'].map((id) => [
      id,
      { test: 'apps/api/test/finance.cjs', command: 'pnpm test:integration', run: 'R06' },
    ]),
  ),
  ...Object.fromEntries(
    ['BID-03', 'FIN-02', 'FIN-03', 'FIN-04', 'FIN-05', 'FAIL-01', 'LOT-01', 'LOT-02'].map((id) => [
      id,
      { test: 'apps/api/test/golden.cjs', command: 'pnpm test:integration', run: 'R07' },
    ]),
  ),
  'LOT-03': {
    test: 'apps/api/test/trading.test.cjs',
    command: 'pnpm --dir apps/api test',
    run: 'R07',
  },
  'UI-01': { test: 'scripts/e2e.mjs', command: 'pnpm test:e2e', run: 'R11' },
  ...Object.fromEntries(
    ['IDEM-01', 'LIVE-01', 'LIVE-02', 'LIVE-03'].map((id) => [
      id,
      { test: 'scripts/e2e.mjs', command: 'pnpm test:e2e', run: 'R12' },
    ]),
  ),
  ...Object.fromEntries(
    [
      'IDEM-02',
      'BID-01',
      'BID-02',
      'RACE-01',
      'RACE-02',
      'RACE-03',
      'RACE-04',
      'RACE-05',
      'RACE-06',
    ].map((id) => [
      id,
      { test: 'apps/api/test/races.cjs', command: 'pnpm test:integration', run: 'R12' },
    ]),
  ),
  ...Object.fromEntries(
    ['FAIL-03', 'FAIL-04'].map((id) => [
      id,
      { test: 'apps/api/test/failures.cjs', command: 'pnpm test:integration', run: 'R12' },
    ]),
  ),
  ...Object.fromEntries(
    ['AUTH-01', 'AUTH-02', 'AUTH-03', 'AUTH-04'].map((id) => [
      id,
      { test: 'apps/api/test/http.cjs', command: 'pnpm test:integration', run: 'R12' },
    ]),
  ),
  'OPS-01': { test: 'scripts/restore.mjs', command: 'pnpm test:smoke', run: 'R14' },
};
const ids = new Set();
const rows = [];
for (const [, fin, invariant, scenario, action, expected] of rules) {
  const id = fin ?? scenario;
  assert(!ids.has(id), `Duplicate requirement: ${id}`);
  ids.add(id);
  const area = id.split('-')[0];
  const proof = evidence[id];
  const path = proof?.code ?? areas[area];
  assert(path && existsSync(path), `Missing implementation area: ${id}`);
  if (proof) {
    const test = read(proof.test);
    assert(proof.partial || test.includes(id), `Missing named test: ${id}`);
    const log = read('docs/PROGRESS.md').split(`## ${proof.run} `)[1]?.split('\n## ')[0];
    assert(log?.includes(id) && log.includes(proof.command), `Missing evidence: ${id}`);
  }
  const status = !proof ? 'Открыто' : proof.partial ? 'Частично' : 'Проверено';
  const title = (invariant ?? action).replaceAll('|', '\\|');
  const result = expected ? `<br>**Итог:** ${expected.replaceAll('|', '\\|')}` : '';
  rows.push(
    `| ${id} | ${title}${result} | [${area}](../${path}) | ${
      proof ? `[Тест](../${proof.test}) · \`${proof.command}\`` : '—'
    } | ${proof ? `[${status}](PROGRESS.md#${proof.run.toLowerCase()})` : status} |`,
  );
}
const declared = new Set([...source.matchAll(/\b[A-Z]{2,}-\d{2}\b/g)].map((m) => m[0]));
assert.deepEqual(ids, declared, 'Check IDs in §§5 and 13');
for (const id of Object.keys(evidence)) assert(ids.has(id), `Unknown requirement: ${id}`);
const output = `# Матрица приёмки

Источник: [§§5 и 13](TradeFlow-Spec.md) · [Прогоны](PROGRESS.md) · [Как обновить](../specs/README.md)

**${ids.size} требований** · подтверждено полностью: ${Object.values(evidence).filter((e) => !e.partial).length} · частично: ${Object.values(evidence).filter((e) => e.partial).length}.

«Открыто» означает отсутствие подтверждённого полного прогона. Ссылка на код помогает найти область проверки. Матрицу формирует \`pnpm docs:generate\`.

| ID | Условие и ожидаемый результат | Код | Тест и команда | Результат |
| --- | --- | --- | --- | --- |
${rows.join('\n')}
`;
if (process.argv.includes('--write')) writeFileSync(matrix, output);
assert(read(matrix) === output, 'Матрица устарела: pnpm docs:generate');

function markdown(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) return markdown(file);
    return file.endsWith('.md') ? [file] : [];
  });
}
const pages = [
  'README.md',
  'AGENTS.md',
  'apps/web/AGENTS.md',
  ...markdown('docs'),
  ...markdown('specs'),
];
for (const file of pages) {
  for (const [, href] of read(file).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^https?:\/\//.test(href)) continue;
    const [path, anchor] = href.split('#');
    const target = path ? resolve(dirname(file), path) : file;
    assert(existsSync(target), `Broken link in ${file}: ${href}`);
    if (anchor) assert(read(target).includes(`id="${anchor}"`), `Missing anchor: ${href}`);
  }
}
console.log(`Проверено: ${pages.length} документов, ${ids.size} требований`);
