import { test } from "node:test";
import { fails, passes } from "./fixtures/workspace.mjs";

const ledger = "libs/backend/ledger/src";
const entry = `${ledger}/domain/index.ts`;
const money = `${ledger}/domain/money.ts`;
const posting = `${ledger}/domain/posting.ts`;
const consumer = `${ledger}/application/write.ts`;

const domain = {
  [entry]: `export { Money } from './money'; export { post } from './posting'`,
  [money]: `export class Money {}`,
  [posting]: `import { Money } from './money'; export function post() { return new Money() }`,
};

test("внешний потребитель использует вход домена, реализации связаны напрямую", (t) => {
  passes(t, { ...domain, [consumer]: `import { post } from '../domain'` });
});

for (const code of [
  `import { Money } from '../domain/money'`,
  `export type { Money } from '../domain/money.js'`,
  `const money = import('#ledger/domain/money')`,
])
  test(`обход входа домена: ${code}`, (t) => {
    fails(t, { ...domain, [consumer]: code }, consumer, "domain/money", /domain\/index\.ts/);
  });

test("цикл при загрузке файлов одного пакета через реэкспорт", (t) => {
  fails(
    t,
    { ...domain, [posting]: `import { Money } from '.'; export const post = () => new Money()` },
    posting,
    ".",
    /цикл .*domain\/index\.ts.*domain\/posting\.ts/,
  );
});

test("ссылка на тип из соседнего модуля не создаёт цикл при загрузке", (t) => {
  passes(t, {
    ...domain,
    [money]: `import type { Order } from './posting'; export class Money { order?: Order }`,
    [posting]: `import { Money } from './money'; export type Order = { price: Money }; export const post = () => new Money()`,
  });
});

test("доменный тип в entities доступен через вход домена, ORM-сущность остаётся приватной", (t) => {
  const root = `${ledger}/index.ts`;
  const entities = `${ledger}/domain/entities`;
  const files = {
    [root]: `export type { Entry } from './domain'`,
    [entry]: `export type { Entry } from './entities/entry'`,
    [`${entities}/entry.ts`]: `export type Entry = { amount: string }`,
  };

  passes(t, files);
  fails(
    t,
    {
      ...files,
      [entry]: `export type { Entry } from './entities/entry.orm-entity'`,
      [`${entities}/entry.orm-entity.ts`]: `export class Entry {}`,
    },
    root,
    "entry.orm-entity.ts",
    /приватное хранилище/,
  );
});

test("метаданные БД можно собрать через index.ts только из ORM-сущностей", (t) => {
  const entities = `${ledger}/infrastructure/persistence/entities`;
  const registration = `${ledger}/persistence.ts`;
  const files = {
    [registration]: `import { Wallet } from './infrastructure/persistence/entities'; export const entities = [Wallet]`,
    [`${entities}/index.ts`]: `export { Wallet } from './wallet.orm-entity'`,
    [`${entities}/wallet.orm-entity.ts`]: `export class Wallet {}`,
  };

  passes(t, files);
  fails(
    t,
    { ...files, [`${entities}/index.ts`]: `export * as Wallet from './wallet.orm-entity'` },
    registration,
    "entities/index.ts",
    /приватное хранилище/,
  );
  fails(
    t,
    {
      ...files,
      [`${entities}/index.ts`]: `export { Wallet } from './wallet.orm-entity'; export const other = 1`,
    },
    registration,
    "entities/index.ts",
    /приватное хранилище/,
  );
  fails(
    t,
    { ...files, [`${entities}/index.ts`]: `export { Wallet } from '../../wallet.repository'` },
    registration,
    "entities/index.ts",
    /приватное хранилище/,
  );
});
