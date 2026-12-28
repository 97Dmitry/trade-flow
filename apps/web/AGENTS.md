# TradeFlow Web

Клиент обращается к `/api/v1` и `/socket.io/` на своём origin. В разработке эти пути проксирует Next.js, в Compose — Nginx. Проверяй оба пути через `pnpm test:dev` и `pnpm test:e2e` из корня.

Формы используют клиент `shared/api`, деньги передают в виде строк копеек. После восстановления сети обновляй снимок через HTTP. Не подменяй актуальный снимок квитанцией повторённой команды.

Для внутренних переходов используй `Link` из `shared/ui`, для обычных GET-форм — `next/form` с `prefetch={false}`. Для каталога и периода сначала нормализуй параметры и передай готовый адрес в `router.push`. Закрытые страницы проходят через `accountPage` или `companyPage`: общий layout не видит `org` из строки запроса. После изменений навигации проверяй возврат по истории при отозванных правах (`tests/e2e/analytics.mjs`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
