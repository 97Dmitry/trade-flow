const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { dirname, join, relative, resolve } = require('node:path');

test('Публичные импорты модулей, независимый домен, отсутствие циклов и единый UnitOfWork', () => {
  const root = resolve(__dirname, '../src');
  const graph = new Map();
  for (const file of readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.ts'))) {
    const [from] = file.split('/');
    const source = readFileSync(join(root, file), 'utf8');
    if (file.includes('/controllers/'))
      assert.doesNotMatch(source, /AppDataSource|EntityManager|['"]typeorm['"]|UnitOfWork/, file);
    if (file.includes('/domain/'))
      assert.doesNotMatch(
        source,
        /@nestjs|typeorm|AppDataSource|process\.env|Date\.now|new Date\(\)/,
        file,
      );
    if (!['core/migrations-runner.ts', 'core/services/unit-of-work.ts'].includes(file)) {
      assert.doesNotMatch(source, /\.transaction\s*\(/, file);
    }
    for (const [, path] of source.matchAll(
      /(?:from\s*|(?:require|import)\s*\(?\s*)['"](\.[^'"]+)['"]/g,
    )) {
      const target = relative(root, resolve(root, dirname(file), path));
      const [to] = target.split('/');
      if (from !== to && to !== '..') {
        const wiring = file.endsWith('.module.ts') && /^[^/]+\/[^/]+\.module$/.test(target);
        const shared =
          /^common\/(types|constants|page|cursor|receipt|filters\/http-exception.filter)$|^core\/(config|telemetry)$/.test(
            target,
          );
        assert(
          !target.includes('/') ||
            wiring ||
            shared ||
            (file === 'worker.ts' && target === 'metrics/worker') ||
            (file === 'main.ts' && target === 'metrics/http'),
          `${file} → ${path}: используйте публичный API модуля`,
        );
        if (!graph.has(from)) graph.set(from, new Set());
        graph.get(from).add(to);
      }
      // Проверяем как импорт модуля целиком, так и импорт файлов его конфигурации.
      if (from === 'ledger') assert.notEqual(to, 'auction', file);
      if (from === 'core')
        assert(['core', 'common', 'data-source'].includes(to), `${file} → ${path}`);
      if (from === 'auction') assert.notEqual(to, 'realtime', file);
      if (from !== 'tools') assert.notEqual(to, 'tools', file);
    }
  }
  const done = new Set();
  function visit(name, path = []) {
    if (done.has(name)) return;
    assert(!path.includes(name), [...path, name].join(' → '));
    for (const to of graph.get(name) ?? []) visit(to, [...path, name]);
    done.add(name);
  }
  for (const name of graph.keys()) visit(name);
});
