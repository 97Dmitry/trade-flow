const assert = require("node:assert/strict");
const test = require("node:test");

test("Чтение каталога обходится без записи в индекс и служебных команд", () => {
  // В образе search-reader этих модулей нет. Проверяем фактические зависимости
  // собранной точки входа, включая транзитивные реэкспорты.
  const { startSearch } = require("../dist/main.js");

  assert.equal(typeof startSearch, "function");

  for (const name of ["writer", "bulk-writer", "aliases", "reconcile", "cli"]) {
    const file = require.resolve(`../dist/infrastructure/opensearch/${name}.js`);

    assert(!require.cache[file], `search-reader загрузил ${name}`);
  }
});
