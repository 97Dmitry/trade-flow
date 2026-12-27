import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { required } from "../../tools/architecture/check.mjs";
import { workspace, passes, fails, entry } from "./fixtures/workspace.mjs";

const manifest = "libs/backend/ledger/package.json";
const barrel = "libs/backend/ledger/src/index.ts";
const api = "apps/api/src/main.ts";
const cli = fileURLToPath(new URL("../../tools/architecture/check.mjs", import.meta.url));

test("служебные входы разрешают регистрацию, но не публикацию PgWalletRepository", (t) => {
  const src = "libs/backend/ledger/src";
  const nest = `${src}/nest.ts`;
  const persistence = `${src}/persistence.ts`;
  const repo = "./infrastructure/persistence/pg-wallet.repository";
  const composition = "libs/backend/auction/src/composition/auction-transactions.module.ts";
  const files = {
    "libs/backend/auction/package.json": {
      name: "@tradeflow/auction",
      exports: { ".": entry("index") },
      dependencies: { "@tradeflow/ledger": "workspace:*" },
    },
    [composition]: `import { LedgerModule } from '@tradeflow/ledger/nest'`,
    [`${src}/infrastructure/persistence/pg-wallet.repository.ts`]:
      "export class PgWalletRepository {}",
    [`${src}/infrastructure/persistence/entities/wallet.orm-entity.ts`]:
      "export class WalletEntity {}",
    [nest]: `import { PgWalletRepository } from '${repo}';
      @Module({ providers: [PgWalletRepository] }) export class LedgerModule {}`,
    [persistence]: `import { WalletEntity } from './infrastructure/persistence/entities/wallet.orm-entity';
      export const ledgerEntities = [WalletEntity]`,
  };

  passes(t, files);
  fails(
    t,
    {
      ...files,
      [nest]: `export { PgWalletRepository } from '${repo}'`,
      [composition]: `import { PgWalletRepository } from '@tradeflow/ledger/nest'`,
    },
    nest,
    "pg-wallet.repository.ts",
    /приватное хранилище/,
  );
});

for (const code of [
  `export const Store = require('./infrastructure/persistence/store').Journal`,
  `export default import('./infrastructure/persistence/store')`,
  `export * from './infrastructure/persistence/store'`,
])
  test(`persistence: запрещена публикация адаптера ${code}`, (t) => {
    const file = "libs/backend/ledger/src/persistence.ts";

    fails(
      t,
      {
        [file]: code,
        "libs/backend/ledger/src/infrastructure/persistence/store.ts": "export class Journal {}",
      },
      file,
      "persistence/store.ts",
      /приватное хранилище/,
    );
  });

for (const subpath of ["nest", "persistence"])
  test(`${subpath}: скрытый реэкспорт адаптера через массив и промежуточный модуль`, (t) => {
    const file = `libs/backend/ledger/src/${subpath}.ts`;

    fails(
      t,
      {
        [file]: `export * from './registry'`,
        "libs/backend/ledger/src/registry.ts": `import { Journal } from './infrastructure/persistence/store';
        const stores = [Journal]; export const registry = [...stores]`,
        "libs/backend/ledger/src/infrastructure/persistence/store.ts": "export class Journal {}",
      },
      file,
      "persistence/store.ts",
      /приватное хранилище/,
    );
  });

function cliEntry(id) {
  const dir = `libs/backend/${id}`;

  return {
    [`${dir}/package.json`]: {
      name: `@tradeflow/${id}`,
      exports: { ".": entry("index"), "./cli": entry("cli") },
    },
    [`${dir}/src/cli.ts`]: "export const seed = () => {}",
  };
}

for (const id of ["auction", "identity", "organization", "ledger", "platform"]) {
  const name = `@tradeflow/${id}/cli`;

  test(`${name}: только apps/cli, тесты и k6 вне графа`, (t) => {
    passes(t, {
      ...cliEntry(id),
      "apps/cli/package.json": {
        name: "@tradeflow/cli",
        dependencies: { [`@tradeflow/${id}`]: "workspace:*" },
      },
      "apps/cli/src/commands/seed.ts": `import { seed } from '${name}'`,
      "tests/support/seed.ts": `import '${name}'`,
      "k6/seed.ts": `import '${name}'`,
    });
    for (const file of [api, "apps/worker/src/main.ts", "libs/backend/auction/src/index.ts"])
      fails(
        t,
        { ...cliEntry(id), [file]: `export * from '${name}'` },
        file,
        name,
        /вход только для apps\/cli: используйте @tradeflow\//,
      );
  });
}

test("запрещены относительный реэкспорт cli и доступ через приватный путь", (t) => {
  fails(
    t,
    { ...cliEntry("ledger"), [barrel]: `export * from './cli'` },
    barrel,
    "./cli",
    /вход только для apps\/cli: используйте @tradeflow\/ledger/,
  );
  const file = "apps/cli/src/main.ts";

  fails(
    t,
    { ...cliEntry("ledger"), [file]: `import '../../../libs/backend/ledger/src/cli'` },
    file,
    "ledger/src/cli",
    /приватный путь: используйте @tradeflow\/ledger/,
  );
});

test("другие пакеты не могут объявлять ./cli", (t) => {
  fails(
    t,
    cliEntry("audit"),
    "libs/backend/audit/package.json",
    "./cli",
    /exports: укажите types и runtime/,
  );
});

test("цикл workspace между манифестами без импортов", (t) => {
  const auction = "libs/backend/auction/package.json";
  const files = {
    [auction]: {
      name: "@tradeflow/auction",
      exports: { ".": entry("index") },
      dependencies: { "@tradeflow/ledger": "workspace:*" },
    },
  };

  passes(t, files);
  files[manifest] = {
    name: "@tradeflow/ledger",
    exports: { ".": entry("index") },
    devDependencies: { "@tradeflow/auction": "workspace:*" },
  };
  fails(t, files, manifest, "@tradeflow/auction", /ledger → auction запрещено: вынесите/);
  fails(t, files, manifest, "@tradeflow/auction", /цикл auction → ledger → auction: уберите/);
});

test("цикл через импорт и workspace-алиас в манифесте", (t) => {
  fails(
    t,
    {
      "libs/backend/auction/src/index.ts": `import '@tradeflow/ledger'`,
      [manifest]: {
        name: "@tradeflow/ledger",
        exports: { ".": entry("index") },
        dependencies: { alias: "workspace:@tradeflow/auction@*" },
      },
    },
    manifest,
    "@tradeflow/auction",
    /цикл auction → ledger → auction: уберите/,
  );
});

test("публичная операция использует приватный репозиторий без его экспорта", (t) => {
  passes(t, {
    [barrel]: `import { Wallet } from './infrastructure/wallet.repository';
    export const open = () => new Wallet().open()`,
  });
});

for (const code of ["export const Store = Wallet", "const A = Wallet; export default { Store: A }"])
  test(`экспорт приватного значения: ${code}`, (t) =>
    fails(
      t,
      { [barrel]: `import { Wallet } from './infrastructure/wallet.repository'; ${code}` },
      barrel,
      "wallet.repository",
      /метаданные вынесите в .\/persistence/,
    ));

test("чистый граф и публичные точки входа до сборки", (t) => {
  passes(t, {
    "apps/api/package.json": {
      name: "@tradeflow/api",
      dependencies: { "@tradeflow/ledger": "workspace:*" },
    },
    [api]: `import '@tradeflow/ledger'; import '@tradeflow/ledger/nest'; import '@tradeflow/ledger/persistence';`,
  });
});

const worker = "apps/worker/src/main.ts";
const workerManifest = "apps/worker/package.json";
const missing = /добавьте @tradeflow\/ledger в dependencies файла apps\/worker\/package\.json/;

test("worker: удаление прямой зависимости ломает импорт реестра даже при наличии ledger у auction", (t) => {
  const dependencies = { "@tradeflow/auction": "workspace:*", "@tradeflow/ledger": "workspace:*" };
  const files = {
    [worker]: `import { ledgerEntities } from '@tradeflow/ledger/persistence'`,
    [workerManifest]: { name: "@tradeflow/worker", dependencies },
    "libs/backend/auction/package.json": {
      name: "@tradeflow/auction",
      exports: { ".": entry("index") },
      dependencies: { "@tradeflow/ledger": "workspace:*" },
    },
  };

  passes(t, files);
  delete dependencies["@tradeflow/ledger"];
  fails(t, files, `${worker}:1`, "@tradeflow/ledger/persistence", missing);
  dependencies["@tradeflow/ledger"] = "workspace:@tradeflow/auction@*";
  fails(t, files, `${worker}:1`, "@tradeflow/ledger/persistence", missing);
});

for (const code of [
  `import '@tradeflow/ledger'`,
  `import { type Port, open } from '@tradeflow/ledger'`,
  `export * from '@tradeflow/ledger'`,
  `require('@tradeflow/ledger')`,
  `import('@tradeflow/ledger')`,
])
  test(`worker: devDependencies недостаточно для ${code}`, (t) =>
    fails(
      t,
      {
        [worker]: code,
        [workerManifest]: {
          name: "@tradeflow/worker",
          devDependencies: { "@tradeflow/ledger": "workspace:*" },
        },
      },
      worker,
      "@tradeflow/ledger",
      missing,
    ));

test("worker: ссылки только на типы не требуют runtime-зависимости", (t) => {
  passes(t, {
    [worker]: `import type { Port } from '@tradeflow/ledger';
      import { type Wallet } from '@tradeflow/ledger';
      export type { Account } from '@tradeflow/ledger';
      export { type Balance } from '@tradeflow/ledger';
      type Entry = import('@tradeflow/ledger').Entry;
      import type Ledger = require('@tradeflow/ledger');`,
    "apps/worker/src/types.d.ts": `import { Journal } from '@tradeflow/ledger'`,
  });
});

test("PostgresJournal приватен при прямом и транзитивном реэкспорте, но доступен внутри операции", (t) => {
  const journal = "./infrastructure/persistence/pg-journal";
  const files = {
    "libs/backend/ledger/src/infrastructure/persistence/pg-journal.ts":
      "export class PostgresJournal {}",
    "libs/backend/ledger/src/public.ts": `import { PostgresJournal as Journal } from '${journal}'; export { Journal as Store }`,
  };

  passes(t, {
    ...files,
    [barrel]: `import { PostgresJournal } from '${journal}'; export function write() { new PostgresJournal() }`,
  });
  for (const code of [`export { PostgresJournal } from '${journal}'`, `export * from './public'`])
    fails(
      t,
      { ...files, [barrel]: code },
      barrel,
      "infrastructure/persistence/pg-journal.ts",
      /приватное хранилище/,
    );
});

for (const [label, exports] of [
  ["без корня", {}],
  ["нет types", { ".": { default: "./dist/index.js" } }],
  ["нет runtime", { ".": { types: "./dist/index.d.ts" } }],
  ["другая реализация", { ".": { ...entry("index"), require: "./dist/nest.js" } }],
  ["src вместо dist", { ".": { ...entry("index"), default: "./src/index.ts" } }],
  ["wildcard", { ".": entry("index"), "./*": entry("index") }],
  ["лишний вход", { ".": entry("index"), "./private": entry("index") }],
  ["нет исходника", { ".": entry("index"), "./nest": entry("missing") }],
  ["подмена корня", { ".": entry("persistence") }],
])
  test(`exports: ${label}`, (t) =>
    fails(
      t,
      { [manifest]: { name: "@tradeflow/ledger", exports } },
      manifest,
      ".",
      /exports: .*types и runtime/,
    ));

test("приватное хранилище через два реэкспорта", (t) => {
  fails(
    t,
    {
      [barrel]: `export * from './public'`,
      "libs/backend/ledger/src/public.ts": `export * from './infrastructure/wallet.repository'`,
    },
    barrel,
    "wallet.repository",
    /метаданные вынесите в .\/persistence/,
  );
});

test("экспорт импортированного репозитория под другим именем", (t) => {
  fails(
    t,
    {
      [barrel]: `import { Wallet } from './infrastructure/wallet.repository'; export { Wallet as Store }`,
    },
    barrel,
    "wallet.repository",
    /метаданные вынесите в .\/persistence/,
  );
});

test("алиас на тестовую фабрику за пределами графа", (t) => {
  fails(
    t,
    {
      [api]: `import 'testing/factory'`,
      "apps/api/tsconfig.json": { compilerOptions: { paths: { "testing/*": ["../../tests/*"] } } },
    },
    api,
    "testing/factory",
    /путь вне графа: используйте публичный вход/,
  );
});

test("объявление paths не может подменить публичную точку входа", (t) => {
  fails(
    t,
    {
      [api]: `import '@tradeflow/ledger'`,
      "apps/api/tsconfig.json": {
        compilerOptions: {
          paths: {
            "@tradeflow/ledger": [
              "../../libs/backend/ledger/src/infrastructure/wallet.repository.ts",
            ],
          },
        },
      },
    },
    api,
    "@tradeflow/ledger",
    /приватный путь: используйте @tradeflow\/ledger/,
  );
});

for (const dir of [...required, "apps/web/app", "apps/web/src"]) {
  test(`полнота обхода: исчез ${dir}`, (t) =>
    fails(t, { [dir]: null }, dir, "обход", /нет исходников: проверьте обязательный каталог/));
}

test("тесты, объявления и сборки не заменяют рабочий код", (t) => {
  fails(
    t,
    {
      "apps/api/src/index.ts": null,
      "apps/api/src/index.test.ts": "",
      "apps/api/src/index.d.ts": "",
      "apps/api/dist/index.js": "",
    },
    "apps/api/src",
    "обход",
    /нет исходников: проверьте обязательный каталог/,
  );
});

for (const target of ["tests", "k6", "fixtures"])
  test(`обход через ${target}`, (t) => {
    fails(
      t,
      { [api]: `import '../../../${target}/sample'`, [`${target}/sample.ts`]: "" },
      api,
      target,
      /путь вне графа: используйте публичный вход/,
    );
  });

test("CLI завершается с ошибкой и показывает путь, зависимость и исправление", (t) => {
  const cwd = workspace(t, { [api]: `import '@tradeflow/ledger/infrastructure/store'` });
  const result = spawnSync(process.execPath, [cli], { cwd, encoding: "utf8" });

  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /apps\/api\/src\/main.ts:1 → @tradeflow\/ledger\/infrastructure\/store: .*используйте @tradeflow\/ledger/,
  );
});
