import { test } from "node:test";
import { passes, fails } from "./fixtures/workspace.mjs";

const web = "apps/web/src/";
const page = "apps/web/app/auctions/page.tsx";
const widget = web + "widgets/trading/index.ts";
const feature = web + "features/place-bid/index.ts";
const intent = web + "features/place-bid/model/intent.ts";
const entity = web + "entities/auction/index.ts";
const shared = web + "shared/api/index.ts";
const server = web + "shared/api/server.ts";
const client = web + "shared/api/client.ts";

for (const layer of ["app", "pages"])
  test(`запрещён второй каталог src/${layer}`, (t) => {
    const file = `${web}${layer}/page.tsx`;

    fails(
      t,
      { [file]: "export default () => null" },
      file,
      "App Router",
      /перенесите маршруты в apps\/web\/app/,
    );
  });

test("App Router → views → widgets → features → entities → shared; раздельные входы", (t) => {
  passes(t, {
    "apps/web/package.json": {
      name: "@tradeflow/web",
      dependencies: { "@tradeflow/contracts": "workspace:*" },
    },
    [page]: `import '@/views/lot'; import '@/shared/api/server';`,
    [web + "views/lot/index.ts"]: `export * from '@/widgets/trading';`,
    [widget]: `'use client'; import '@/features/place-bid';`,
    [feature]: `import './model/intent'; import '@/entities/auction';`,
    [intent]: `import '@/shared/lib'; import '@/shared/lib/client';`,
    [web + "shared/lib/index.ts"]: `export { add } from './money'`,
    [web + "shared/lib/client.ts"]: `'use client'; export { useDateFormatter } from './date'`,
    [web + "shared/lib/date.ts"]: `export function useDateFormatter() {}`,
    [web + "shared/lib/money.ts"]: `export const add = (a,b) => a+b;`,
    [entity]: `import '@/shared/api/client';`,
    [client]: `import '@tradeflow/contracts';`,
    [server]: `import 'server-only'; import 'next/headers'`,
  });
});

for (const [file, code, target, name, reason] of [
  [
    intent,
    `import { minor } from '@/shared/lib/money'`,
    web + "shared/lib/money.ts",
    "@/shared/lib/money",
    /приватный файл: используйте @\/shared\/lib/,
  ],
  [
    web + "shared/ui/button.tsx",
    `export { cn } from '../lib/cn'`,
    web + "shared/lib/cn.ts",
    "../lib/cn",
    /приватный файл: используйте @\/shared\/lib/,
  ],
  [
    shared,
    `import '@/features/place-bid'`,
    feature,
    "@/features",
    /импорт вверх shared → features: перенесите композицию/,
  ],
  [
    entity,
    `import '../../widgets/trading'`,
    widget,
    "../../widgets",
    /импорт вверх entities → widgets: перенесите композицию/,
  ],
  [
    feature,
    `import '../cancel/model/check'`,
    web + "features/cancel/model/check.ts",
    "../cancel",
    /соседние слайсы: свяжите/,
  ],
  [
    entity,
    `import '@/entities/bid'`,
    web + "entities/bid/index.ts",
    "@/entities/bid",
    /соседние слайсы: свяжите/,
  ],
  [
    widget,
    `import '@/features/place-bid/model/intent'`,
    intent,
    "@/features/",
    /приватный файл: используйте @\/features\/place-bid/,
  ],
  [
    widget,
    `import '../../features/place-bid/model/intent.js'`,
    intent,
    "../../features/",
    /приватный файл: используйте @\/features\/place-bid/,
  ],
  [intent, `import '..'`, feature, "..", /относительный импорт без собственного index/],
  [
    feature,
    `import '@/features/place-bid/model/intent'`,
    intent,
    "@/features/",
    /относительный импорт без собственного index/,
  ],
  [
    page,
    `import '@tradeflow/auction'`,
    widget,
    "@tradeflow/auction",
    /web → auction запрещено: используйте @tradeflow\/contracts/,
  ],
  [shared, `import 'typeorm'`, widget, "typeorm", /используйте @tradeflow\/contracts/],
  [web + "shared/lib/money.ts", `import 'react'`, widget, "react", /вынесите React в ui/],
])
  test(`${file}: ${code}`, (t) => fails(t, { [file]: code, [target]: "" }, file, name, reason));

for (const [source, code, dependency] of [
  [shared, `import('@tradeflow/auction' as const)`, "@tradeflow/auction"],
  [shared, `export * from './server'`, "shared/api/server.ts"],
  [shared, `export * from 'next/headers'`, "next/headers"],
  [shared, `import 'server-only'`, "server-only"],
  [shared, `export * from '@tradeflow/auction'`, "@tradeflow/auction"],
  ["libs/contracts/src/index.ts", `export * from '@tradeflow/ledger'`, "@tradeflow/ledger"],
])
  test(`браузерный граф: цепочка до ${dependency}`, (t) => {
    fails(
      t,
      {
        [widget]: `'use client'; import('@/features/place-bid')`,
        [feature]: `export * from '@/shared/api'`,
        [shared]: `export * from '@tradeflow/contracts'`,
        [server]: "",
        [source]: code,
      },
      widget,
      dependency,
      /features\/place-bid\/index.ts → .*shared\/api\/index.ts → .*серверная зависимость в браузере: выделите безопасный client.ts/,
    );
  });

test("явный client.ts даже без директивы", (t) => {
  fails(
    t,
    { [client]: `import './server'`, [server]: "" },
    client,
    server,
    /выделите безопасный client.ts/,
  );
});

test("общий index.ts смешивает client и server даже без импортирующего экрана", (t) => {
  fails(
    t,
    { [shared]: `export * from './server'; export * from './client';`, [server]: "", [client]: "" },
    shared,
    server,
    /выделите безопасный client.ts/,
  );
});
