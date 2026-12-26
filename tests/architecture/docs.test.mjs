import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkAnchor, matrix } from '../../scripts/lib/docs-matrix.mjs';
import { registry, regressions } from '../../scripts/lib/docs-registry.mjs';
import { sourceInput, version } from '../../scripts/lib/docs-version.mjs';

const current = `sha256:${'a'.repeat(64)}`;
const history = Array.from({ length: 16 }, (_, i) => {
  const number = String(i + 1).padStart(2, '0');
  return `<a id="r${number}"></a>\n## R${number} · история\nBID-03 pnpm test`;
}).join('\n');
const rule = '| <a id="bid-03"></a>BID-03 | действие | итог |';
const binding = ['BID-03', 'lot.ts', 'Lot.bid', ['lot.test.cjs', 'BID-03: торги', 'pnpm test']];
const record = `TF-RUN | ${current} | pnpm test | Linux | pass | BID-03 | ["lot.test.cjs#BID-03: торги"]`;
const fixture = {
  'specs/acceptance.md': `## Ставки\n${rule}`,
  'docs/PROGRESS.md': history,
  'package.json': '{"scripts":{"test":"node --test"}}',
  'lot.ts': 'export class Lot {\n  bid() {}\n}',
  'lot.test.cjs': "test('BID-03: торги', () => {\n  assert(true);\n});",
};

function generate(overrides = {}, entries = [binding], revision = current) {
  const files = { ...fixture, ...overrides };
  return matrix(
    (path) => {
      assert(Object.hasOwn(files, path), `Missing file: ${path}`);
      return files[path];
    },
    entries,
    revision,
  );
}

test('Продуктовые ID связаны с актуальными объявлениями, регрессии UI учитываются отдельно', () => {
  const read = (file) => readFileSync(file, 'utf8');
  const output = matrix(read, registry, current, regressions);
  assert.equal(registry.length, 34);
  const criteria = read('specs/acceptance.md');
  for (const [id] of registry) {
    const anchor = id.toLowerCase();
    checkAnchor(criteria, anchor, id);
    assert(output.includes(`[${id}](../specs/acceptance.md#${anchor})`), id);
  }
  assert.deepEqual(
    regressions.map(([id]) => id),
    ['F2', 'F3', 'F5', 'F6'],
  );
  for (const [id] of regressions) {
    const anchor = id.toLowerCase();
    checkAnchor(read('specs/refactor.md'), anchor, id);
    checkAnchor(output, anchor, id);
  }
});

test('Интеграционный .test.cjs может экспортировать именованную функцию без node:test', () => {
  const entries = [['BID-03', 'lot.ts', 'Lot.bid', ['lot.test.cjs', 'run', 'pnpm test']]];
  const files = {
    'lot.test.cjs': `exports.run = async () => { assert.ok(true); console.log('BID-03: итог') };`,
  };
  assert.match(generate(files, entries), /lot\.test\.cjs › run/);
  files['lot.test.cjs'] = `exports.run = () => { /* assert.ok('BID-03') */ };`;
  assert.throws(() => generate(files, entries), /No assertions/);
  files['lot.test.cjs'] = `/* exports.run = async () => { assert.ok('BID-03') }; */`;
  assert.throws(() => generate(files, entries), /Missing named test/);
});

test('Дубликат ID, повтор привязки и пропуск требования останавливают генерацию', () => {
  assert.throws(
    () => generate({ 'specs/acceptance.md': `## Ставки\n${rule}\n${rule}` }),
    /Duplicate requirement/,
  );
  assert.throws(() => generate({}, [binding, binding]), /Duplicate binding/);
  assert.throws(() => generate({}, []), /Missing binding/);
});

test('Критерии не зависят от нумерации глав, но требуют якоря и правильного формата', () => {
  const from = (text) => generate({ 'specs/acceptance.md': text });
  assert.equal(from(`## Покупатель\n${rule}`), generate());
  assert.throws(() => from(rule.replace('<a id="bid-03"></a>', '')), /Missing anchor/);
  assert.throws(() => from(`${rule}\nFIN-01. Текст вне списка`), /Check IDs/);
  assert.throws(() => from(rule.replace('BID-03', 'FIN-01')), /Invalid format/);
});

test('Нужны реальные пути, объявления и проверка, одного ID недостаточно', () => {
  assert.throws(() => generate({ 'lot.test.cjs': '// BID-03: торги' }), /Missing named test/);
  assert.throws(
    () => generate({ 'lot.test.cjs': "test('BID-03: торги', () => {\n});" }),
    /No assertions/,
  );
  assert.throws(() => generate({ 'lot.ts': '// Lot.bid()' }), /Missing symbol/);
  assert.throws(() => generate({}, [['BID-03', 'gone.ts', 'Lot.bid', binding[3]]]), /Missing file/);
});

test('Отсутствующий, повторённый якорь, недоступная строка и потеря истории обнаруживаются', () => {
  const anchor = '<a id="bid-03"></a>';
  checkAnchor(anchor, 'bid-03', 'spec.md#bid-03');
  for (const text of ['', anchor + anchor]) {
    assert.throws(() => checkAnchor(text, 'bid-03', 'spec.md#bid-03'), /anchor/);
  }
  assert.throws(() => checkAnchor('one', 'L2', 'lot.ts#L2'), /Invalid line/);
  assert.throws(
    () => generate({ 'docs/PROGRESS.md': history.replace('## R15', '## X') }),
    /Missing run/,
  );
});

test('Совпадение текста и старый успех не подтверждают текущую версию; вывод стабилен', () => {
  assert.match(generate(), /Не подтверждено/);
  const files = { 'docs/PROGRESS.md': `${history}\n${record}` };
  const output = generate(files);
  assert.equal(generate(files), output);
  assert.match(output, /pass · R16.*PROGRESS.md#r16/);
  assert.match(output, /lot.ts#L2/);
  assert.match(generate(files, [binding], `sha256:${'b'.repeat(64)}`), /Не подтверждено/);
});

test('Неполный прогон отвергается, последний отказ отменяет успех той же версии', () => {
  const run = (line) => generate({ 'docs/PROGRESS.md': `${history}\n${line}` });
  assert.throws(() => run(record.replace('Linux', '')), /Incomplete run/);
  assert.throws(() => run(record.replace('pnpm test', 'pnpm lint')), /Unknown check/);
  assert.throws(() => run(record.replace(current, 'HEAD')), /Invalid version/);
  assert.throws(() => run(record.split(' | [')[0]), /Missing named checks/);
  assert.throws(() => run(record.replace('lot.test', 'missing.test')), /Invalid checks/);
  assert.match(run(`${record}\n${record.split(' | [')[0].replace('pass', 'fail')}`), /fail · R16/);
});

test('Журнал не принимает частичный или повторённый набор проверок одной команды', () => {
  const other = ['other.cjs', 'run', 'pnpm test'];
  const run = (keys) =>
    generate(
      {
        'other.cjs': 'exports.run = () => { assert(true); };',
        'docs/PROGRESS.md': `${history}\n${record.split(' | [')[0]} | ${JSON.stringify(keys)}`,
      },
      [[...binding, other]],
    );
  const key = 'lot.test.cjs#BID-03: торги';
  assert.throws(() => run([key]), /Invalid checks/);
  assert.throws(() => run([key, key]), /Invalid checks/);
  assert.throws(() => run([key, 'other.cjs#wrong']), /Invalid checks/);
  assert.match(run([key, 'other.cjs#run']), /1 из 1/);
});

test('Все команды одного ID нужны для полного подтверждения', () => {
  const second = ['lot.test.cjs', 'BID-03: торги', 'pnpm other'];
  const files = {
    'package.json': '{"scripts":{"test":"node --test","other":"node --test"}}',
    'docs/PROGRESS.md': `${history}\n${record}`,
  };
  assert.match(generate(files, [[...binding, second]]), /0 из 1/);
  files['docs/PROGRESS.md'] += `\n${record.replace('pnpm test', 'pnpm other')}`;
  assert.match(generate(files, [[...binding, second]]), /1 из 1/);
  files['docs/PROGRESS.md'] += `\n${record.replace('Linux', 'WSL')}`;
  assert.match(generate(files, [[...binding, second]]), /0 из 1[\s\S]*разные среды/);
  files['docs/PROGRESS.md'] =
    `${history}\n${record}\n${record.replace('pnpm test', 'pnpm other').replace(current, `sha256:${'b'.repeat(64)}`)}`;
  assert.match(generate(files, [[...binding, second]]), /0 из 1[\s\S]*Не подтверждено/);
});

test('Отпечаток учитывает путь, содержание, режим исполнения и исключает локальные выходы', () => {
  for (const path of [
    'apps/api/package.json',
    'libs/backend/auction/src/a.ts',
    'tests/a.cjs',
    'k6/test.js',
    'infra/nginx/conf',
    'scripts/test.mjs',
    'tools/architecture/check.mjs',
    '.github/workflows/ci.yml',
    'db/a.sql',
    'fixtures/a.json',
    'pnpm-lock.yaml',
  ]) {
    assert(sourceInput(path, false), path);
  }
  for (const path of [
    'apps/web/.next/trace',
    'apps/api/dist/a.js',
    'libs/x/node_modules/z.js',
    'tests/artifacts/result.json',
    '.env',
    'apps/web/.env.local',
    'docs/PROGRESS.md',
    'specs/README.md',
  ]) {
    assert(!sourceInput(path, true), path);
  }
  const files = [
    ['cli', true],
    ['package.json', false],
  ];
  const hash = version(files, () => 'a');
  assert.equal(
    version(files.toReversed(), () => 'a'),
    hash,
  );
  assert.notEqual(
    version(files, () => 'b'),
    hash,
  );
  assert.notEqual(
    version([['cli', false], files[1]], () => 'a'),
    hash,
  );
  assert.notEqual(
    version([['bin', true], files[1]], () => 'a'),
    hash,
  );
});
