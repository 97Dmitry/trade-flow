const { test } = require("node:test");
const { passes, fails, entry } = require("./fixtures/workspace.mjs");
const { projects } = require("../../tools/architecture/projects.mjs");

const auction = "libs/backend/auction/src/";
const bid = auction + "application/place-bid.ts";
const ledger = "libs/backend/ledger/src/index.ts";
const domain = auction + "domain/price.ts";
const controller = "apps/api/src/http/bids.controller.ts";
const report = "libs/backend/reporting/src/query.ts";
const repository = "libs/backend/ledger/src/infrastructure/wallet.repository.ts";

test("Доставка читает только собственный inbox, включая JOIN и квалифицированные имена", (t) => {
  const file = "apps/notifications-delivery/src/infrastructure/pg-inbox.ts";

  passes(t, {
    [file]: `db.query('SELECT * FROM notification_delivery.inbox FOR UPDATE SKIP LOCKED')`,
  });

  for (const sql of [
    "UPDATE public.notifications SET read_at=now()",
    "SELECT * FROM notification_delivery.inbox i JOIN auctions a USING(id)",
    "SELECT * FROM wallets",
  ]) {
    fails(
      t,
      { [file]: `db.query('${sql}')` },
      file,
      "строка 1",
      /только notification_delivery.inbox/,
    );
  }
});
for (const table of ["outbox", "idempotency_keys"])
  test(`запись в ${table} принадлежит platform`, (t) => {
    const file = "libs/backend/notifications/src/infrastructure/pg-inbox.ts";
    const code = `db.query('INSERT INTO ${table} DEFAULT VALUES')`;

    passes(t, { "libs/backend/platform/src/store.ts": code });
    fails(
      t,
      { [file]: code },
      file,
      "строка 1",
      new RegExp(`чужая таблица ${table}: используйте @tradeflow/platform`),
    );
  });

function consumer(id, ...dependencies) {
  return {
    name: `@tradeflow/${id}`,
    exports: { ".": entry("index") },
    dependencies: Object.fromEntries(
      dependencies.map((name) => [`@tradeflow/${name}`, "workspace:*"]),
    ),
  };
}

test("собственный порт query и независимые транзакции разрешены", (t) => {
  passes(t, {
    [bid]: `interface Reader { query(criteria: string): Promise<string> }
      class Handler { constructor(private reader: Reader) {}
        find() { return this.reader.query('criteria') } }
      function find(manager: Reader) { return manager.query('criteria') }`,
    [repository]: `async function run(unit: UnitOfWork) {
      await unit.run(work); await unit.snapshot(read);
      return unit.run(() => jobs.run(work));
    }`,
  });
});

for (const code of [
  "this.unit.run(() => this.unit.run(work))",
  "const tx = new UnitOfWork(); tx.run(() => tx.snapshot(read))",
  "new UnitOfWork().run(() => new UnitOfWork().snapshot(read))",
  "function write(tx: UnitOfWork) { return tx.run(async () => tx.run(work)) }",
  "class Repo { constructor(private tx: UnitOfWork) {} write(){ this.tx.snapshot(() => this.tx.run(work)) } }",
])
  test(`вложенный UnitOfWork: ${code}`, (t) =>
    fails(
      t,
      { [repository]: code },
      repository,
      "строка 1",
      /вторая транзакция: используйте текущий UnitOfWork/,
    ));

for (const code of [
  `export function load() { return import(pkg); } const pkg='@tradeflow/auction'`,
  `const pkg='other'; function load() { const run = () => require(pkg); const pkg = '@tradeflow/auction'; return run() }`,
  `export const load = () => require.resolve(pkg); const id='auction'; export const pkg = '@tradeflow/' + id`,
  `function load() { const id='other'; return import(pkg) } const id='auction'; const pkg=\`@tradeflow/\${id}\``,
  `import('@tradeflow/auction' as const)`,
  `const pkg = '@tradeflow/auction' satisfies string; import(pkg!)`,
  `require(<string>('@tradeflow/' + 'auction'))`,
])
  test(`статический импорт с TS-обёрткой: ${code}`, (t) =>
    fails(
      t,
      { [ledger]: code },
      ledger,
      "@tradeflow/auction",
      /ledger → auction запрещено: вынесите/,
    ));

test("локальные имена затеняют внешнюю константу, циклические ссылки не зацикливают обход", (t) => {
  passes(t, {
    [ledger]: `const pkg='@tradeflow/auction';
      function load(pkg: string) { return import(pkg) }
      function nested() { const run = () => import(pkg); const pkg = 'other'; return run() }
      const byName = ({pkg}) => require(pkg);
      { let pkg = 'other'; require(pkg) }
      const a = b, b = a; import(a)`,
  });
});

test("разрешённый динамический импорт и запрет прямого запроса без литерала", (t) => {
  passes(t, {
    "libs/backend/auction/package.json": consumer("auction", "ledger"),
    [bid]: `import('@tradeflow/ledger' as const)`,
  });
  fails(t, { [bid]: "this.manager.query(sql)" }, bid, "строка 1", /используйте прикладной порт/);
  fails(
    t,
    { [bid]: "function load(reader: QueryRunner) { reader.query(sql) }" },
    bid,
    "строка 1",
    /используйте прикладной порт/,
  );
});

test("старые пути: домен, публичный ledger и запрет внутреннего репозитория", (t) => {
  const old = {
    "libs/backend": null,
    ...Object.fromEntries(
      projects
        .filter(({ type, id }) => type === "app" && !["api", "web"].includes(id))
        .map(({ root }) => [root, null]),
    ),
    "apps/api/src/auction/domain/bidding.ts": "export {}",
    "apps/api/src/ledger/index.ts": "export {}",
    "apps/api/src/ledger/infrastructure/store.ts": "export {}",
  };
  const handler = "apps/api/src/auction/application/bid.ts";

  passes(t, { ...old, [handler]: `import '../../ledger'` });
  fails(
    t,
    { ...old, [handler]: `import '../../ledger/infrastructure/store'` },
    handler,
    "ledger/infrastructure/store",
    /используйте публичный API ledger\/index.ts/,
  );
});

test("PlaceBid → Ledger, свой домен, регистрация снаружи, проекции и одна транзакция", (t) => {
  passes(t, {
    "libs/backend/auction/package.json": consumer(
      "auction",
      "organization",
      "platform",
      "notifications",
      "audit",
    ),
    "libs/backend/organization/package.json": consumer("organization", "identity", "ledger"),
    "apps/api/package.json": consumer("api", "auction"),
    "apps/worker/package.json": consumer("worker", "ledger"),
    "apps/cli/package.json": consumer("cli", "ledger"),
    [bid]: `import type { Port } from '@tradeflow/ledger';
      import '../domain/price.js'; import '@tradeflow/organization'; import '@tradeflow/platform';
      import '@tradeflow/notifications'; import '@tradeflow/audit';`,
    [domain]: `// import 'typeorm'\nconst text = "require('@nestjs/core')"; new Date(123);`,
    [controller]: `import '@tradeflow/auction'; import '@nestjs/common'`,
    "apps/worker/src/worker.module.ts": `import '@tradeflow/ledger/nest';`,
    "apps/cli/src/bootstrap/db.ts": `import '@tradeflow/ledger/persistence';`,
    [report]: `db.query('SELECT * FROM wallets');`,
    [repository]: `db.query('UPDATE wallets SET amount = 0')`,
    "libs/backend/platform/src/unit-of-work.ts": `db.transaction(run)`,
    "libs/backend/organization/src/create.ts": `import '@tradeflow/identity'; import '@tradeflow/ledger';`,
  });
});

for (const [file, code, name, reason, extra] of [
  [
    bid,
    `import type { X } from '@tradeflow/ledger/src/infrastructure/wallet.repository'`,
    "ledger/src",
    /используйте @tradeflow\/ledger/,
  ],
  [
    bid,
    `export * from '../../../ledger/src/infrastructure/wallet.repository.js'`,
    "wallet.repository",
    /приватный путь: используйте @tradeflow\/ledger/,
  ],
  [
    bid,
    `import X = require('#ledger/infrastructure/wallet.repository')`,
    "#ledger/",
    /приватный путь: используйте @tradeflow\/ledger/,
  ],
  [
    bid,
    `type Port = import('~/ledger').Port`,
    "~/ledger",
    /приватный путь: используйте @tradeflow\/ledger/,
  ],
  [bid, `import '@tradeflow/ledger/nest'`, "ledger/nest", /точке сборки приложения/],
  [bid, `import '@tradeflow/ledger/persistence'`, "ledger/persistence", /точке сборки приложения/],
  [
    bid,
    `import '../infrastructure/store'`,
    "../infrastructure",
    /собственный порт/,
    { [auction + "infrastructure/store.ts"]: "" },
  ],
  [bid, `import type { EntityManager } from 'typeorm'`, "typeorm", /порт вместо ORM/],
  [bid, 'db.query("select * from holds")', "строка 1", /прикладной порт/],
  [bid, 'const q = "UPDATE wallets SET value=1"', "строка 1", /перенесите запрос в infrastructure/],
  [
    ledger,
    `const pkg = 'auction'; import(\`@tradeflow/\${pkg}\`)`,
    "@tradeflow/auction",
    /ledger → auction запрещено: вынесите/,
  ],
  [
    ledger,
    `require('@tradeflow/' + 'auction')`,
    "@tradeflow/auction",
    /ledger → auction запрещено: вынесите/,
  ],
  [
    "libs/backend/identity/src/session.ts",
    `import '@tradeflow/organization'`,
    "organization",
    /identity → organization запрещено: вынесите/,
  ],
  ...["platform", "audit", "notifications", "reporting"].map((id) => [
    `libs/backend/${id}/src/file.ts`,
    `export * from '@tradeflow/auction'`,
    "@tradeflow/auction",
    /→ auction запрещено: вынесите/,
  ]),
  ...["@nestjs/common", "typeorm", "node:http", "@tradeflow/contracts", "@tradeflow/ledger"].map(
    (name) => [domain, `import '${name}'`, name, /только собственный domain/],
  ),
  ...["Date.now()", "new Date()", "fetch(url)", "process.env.X", "new WebSocket(url)"].map(
    (code) => [domain, code, "строка 1", /передайте данные и время извне/],
  ),
  [domain, `import '../application/place-bid'`, "place-bid", /собственный domain/, { [bid]: "" }],
  [controller, `import 'pg'`, "pg", /вызовите публичный сценарий/],
  [controller, `db.query("SELECT * FROM users")`, "строка 1", /прикладной порт/],
  [controller, `setInterval(closeNext, 60)`, "строка 1", /apps\/worker/],
  [repository, `manager.transaction(run)`, "строка 1", /текущий UnitOfWork/],
  [
    repository,
    `manager.query("INSERT INTO users VALUES (1)")`,
    "строка 1",
    /используйте @tradeflow\/identity/,
  ],
  [report, `db.query("DELETE FROM users")`, "строка 1", /перенесите запись владельцу/],
  [report, `db.save(row)`, "строка 1", /перенесите запись владельцу/],
  [
    "apps/worker/src/jobs/job.ts",
    `import 'fastify'`,
    "fastify",
    /оставьте HTTP-сессии в apps\/api/,
  ],
  ...["worker", "cli"].map((id) => [
    `apps/${id}/src/main.ts`,
    `import '../../api/src/index'`,
    "api/src",
    /→ api запрещено: вынесите/,
  ]),
  ...["react", "typeorm", "@nestjs/common", "node:fs"].map((name) => [
    "libs/contracts/src/index.ts",
    `import '${name}'`,
    name,
    /оставьте только переносимый транспорт/,
  ]),
  [
    "libs/contracts/src/index.ts",
    `import '../../../apps/api/src/index'`,
    "api/src",
    /contracts → api запрещено: вынесите/,
  ],
  [
    "libs/contracts/src/index.ts",
    `fetch('/api')`,
    "строка 1",
    /перенесите вызов в функцию транспорта/,
  ],
])
  test(`${file}: ${code}`, (t) => fails(t, { ...extra, [file]: code }, file, name, reason));

test("цикл через два публичных index.ts", (t) => {
  fails(
    t,
    {
      [auction + "index.ts"]: `export * from '@tradeflow/ledger'`,
      [ledger]: `export * from '@tradeflow/auction'`,
    },
    ledger,
    "@tradeflow/auction",
    /цикл auction → ledger → auction: уберите обратную связь/,
  );
});
