# Границы зависимостей и серверные контексты · C–D

[План A–H](../refactor.md) · [Архитектура](../../docs/ARCHITECTURE.md) · [Путь одной ставки](../../docs/walkthroughs/place-bid.md) · [Интерфейс E](web.md)

<a id="c"></a>

## C. Защитить границы до переноса

**C1. Разрешённые зависимости.** [Правила импортов](../../tools/architecture/rules.mjs#L4) ограничивают вызовы между контекстами. На чтении допустимо объединять данные нескольких владельцев в одну проекцию. Изменение проходит через операцию [владельца таблицы](../../tools/architecture/rules.mjs#L335).

| Откуда | К каким пакетам можно обращаться | Пример нарушения |
| --- | --- | --- |
| `auction` | `ledger`, `organization`, `notifications`, `audit`, `platform` | Смена резерва прямым SQL из репозитория лота |
| `organization` | `identity`, `ledger`, `audit`, `notifications`, `platform` | Запись кошелька при создании компании в обход `ledger` |
| `identity`, `ledger`, `notifications`, `audit`, `reporting` | `platform` | Обратный импорт `auction` из журнала или запись из отчёта |
| `platform`, `contracts` | Внутренних зависимостей на другие проекты нет | Выбор победителя в платформе или серверный драйвер в контракте |
| `web` | `contracts` | Попадание серверного кода в браузер через реэкспорт |

Домен получает время и состояние аргументами. Прикладной слой обращается к своему домену, портам и разрешённым операциям соседей. SQL и привязка к соединению остаются в инфраструктуре. Точки сборки подключают провайдеры и метаданные ORM. Общий реестр моделей не даёт права изменять соседние таблицы.

**C2. Проверка.** `pnpm arch:check` собирает серверные проекты, запускает [анализатор](../../tools/architecture/check.mjs) и [тесты правил](../../tests/architecture). При переносе или изменении экспорта проверить обе стороны каждой границы:

1. [Разрешение импортов](../../tools/architecture/resolve-imports.mjs): относительный путь, алиас, тип, реэкспорт и динамический импорт с известным путём ведут к одному владельцу. [Публичная операция `ledger` доступна из `auction`](../../tests/architecture/backend-boundaries.test.cjs#L110); внутренний репозиторий и обратная зависимость запрещены.
2. [Граф пакетов](../../tools/architecture/graph.mjs): сверить проекты, теги и связи с [графом Nx](../../tests/architecture/nx-graph.test.mjs#L95). Цикл через `index.ts`, [пустой пакет](../../tests/architecture/workspace-exports.test.mjs#L381) или обход экспорта должны завершать проверку с ошибкой. В [диагностике](../../tests/architecture/workspace-exports.test.mjs#L407) нужны путь, зависимость и способ исправления.
3. [Графы NestJS](../../tests/architecture/nest-graphs.test.cjs): собрать API и worker независимо. У worker нет HTTP-контроллеров приложения, у API — процесса закрытия лотов. Отдельно проверить [достижимость серверных зависимостей из браузера](../../tests/architecture/frontend-boundaries.test.mjs).

Статический анализ видит зависимости и распознаваемые обращения к хранилищу. Атомарность и порядок блокировок проверяются на PostgreSQL в [D4](#d4).

<a id="d"></a>

## D. Разделить запуск и владение данными

**D1. Точки запуска и контракт.** [API](../../apps/api/src/bootstrap) принимает [HTTP](../../apps/api/src/http) и [Socket.IO](../../apps/api/src/realtime). Проверка входа, прав и преобразование ответа остаются на границе API. [Worker](../../apps/worker/src/jobs) запускает фоновые задачи. [CLI](../../apps/cli/src/commands) выполняет одну команду и завершается. Сверить [генератор](../../scripts/contract.mjs), [OpenAPI](../../libs/contracts/openapi.json) и клиент командой `pnpm api:check`, затем проверить фактические ответы [через HTTP](../../tests/integration/contracts/http.test.cjs).

<a id="d2"></a>

**D2. Торги.** Выделить [переходы лота](../../libs/backend/auction/src/domain/auction.aggregate.ts) из транспорта и хранения. [Команды продавца](../../libs/backend/auction/src/application/auction-commands.ts) подготавливают данные, агрегат решает, допустим ли переход. Для ставки нужны состояние лота и лидер. Историю читает [проекция](../../libs/backend/auction/src/infrastructure/queries/pg-auction-reader.ts). На одном снимке сверить права, версию лота, лидера и историю. Изменение [окна продления](../../docs/ARCHITECTURE.md#extension) затрагивает правило и [примеры на границах](../auctions/lifecycle.md#deadline).

При [закрытии](../../libs/backend/auction/src/application/close-auction/close-auction.handler.ts#L17) выбрать один просроченный лот через [FOR UPDATE SKIP LOCKED](../../libs/backend/auction/src/infrastructure/persistence/pg-auction.repository.ts#L36), повторно проверить срок и сверить резерв с победившей ставкой. В [двух конкурентных попытках](../auctions/close-auction.md) для `SOLD` должна остаться одна сделка с одной операцией расчёта, для `UNSOLD` — ни одной. Цикл и задержка следующей попытки принадлежат [worker](../../apps/worker/src/jobs/close-due-auctions.job.ts).

**D3. Деньги.** [TransactionLedger](../../libs/backend/ledger/src/application/ledger-writer.ts) связывает [блокировку кошельков](../../libs/backend/ledger/src/infrastructure/persistence/pg-wallet.repository.ts), [проверку резерва](../../libs/backend/ledger/src/domain/hold.ts) и [запись проводок](../../libs/backend/ledger/src/infrastructure/persistence/pg-journal.ts). Лот передаёт идентификаторы и сумму. При расхождении компании, ставки или суммы резерва операция останавливается. Проверить [конкуренцию за остаток](../ledger/reservations.md), [расчёт](../ledger/settlement.md) и [независимую сверку](../../libs/backend/ledger/src/infrastructure/reconciliation/reconcile.ts).

<a id="d4"></a>

**D4. Сквозная проверка PlaceBid.** [Порт транзакции](../../libs/backend/auction/src/application/ports/auction-transaction.port.ts) ограничивает доступные операции. [Адаптер](../../libs/backend/auction/src/infrastructure/persistence/pg-auction-transaction.ts) связывает их с одним менеджером на попытку. [Порядок блокировок и точка commit](../../docs/ARCHITECTURE.md#bid-transaction) общие для обработчика и его адаптеров.

- Пройти [план ставки](../auctions/place-bid/plan.md) и [задачи с тестами](../auctions/place-bid/tasks.md). Проверить права перед выдачей квитанции. Отказ после отзыва членства не раскрывает старый ответ.
- При ожидании кошелька проверить время после снятия блокировки ([RACE-04](../../docs/TRACEABILITY.md#race-04)). При одновременном закрытии учесть продление ([RACE-05](../../docs/TRACEABILITY.md#race-05)).
- [Прервать команду](../../tests/integration/failures/transaction-rollback.test.cjs#L13) после `RELEASE` и отдельно после вставки в outbox. С другого подключения проверить лидера, версию, деньги, аудит, событие и ключ. После отката повтор даёт один результат. Окончательный бизнес-отказ сохраняет свою квитанцию.

**D5. Соседние контексты.** Проверять границы через наблюдаемое действие: [выход из сессии](../identity/session.md), [отзыв членства](../organizations/membership.md), [уведомление получателю](../notifications/inbox.md), [выписку](../ledger/statement.md), [доступ к аудиту](../../tests/integration/contracts/http.test.cjs#L196), [сводку покупателя и продавца](../reporting/summary.md). При смене компании проверить отсутствие чужих полей в проекциях и событиях.

**D6. Платформа.** Вынести общие механизмы: [соединение и время](../../libs/backend/platform/src/database), [квитанции](../../libs/backend/platform/src/idempotency), [чтение](../../libs/backend/platform/src/queries), [outbox](../../libs/backend/platform/src/outbox), [доставку](../../libs/backend/platform/src/messaging), [настройки](../../libs/backend/platform/src/config) и [телеметрию](../../libs/backend/platform/src/telemetry). Финансовые последствия фиксируются до публикации. При сбое брокера проверить [восстановление очереди и повторную доставку](../realtime/delivery.md).

**D7. Завершение переноса.** Для каждого владельца в [карте контекстов](../../docs/ARCHITECTURE.md#contexts) сверить вызовы из приложений и тестов, регистрацию моделей, [сборку образов](../../infra/api.Dockerfile), [локальный запуск](../../scripts/dev.mjs) и [подготовку нагрузки](../../k6/fixture.cjs). Удалять переходный импорт после переноса последнего потребителя. Повторить `pnpm arch:check` и связанные интеграционные сценарии на чистой сборке. Итог R17: 442 файла, 165 архитектурных тестов, 36 операций OpenAPI. [Условия и ограничения прогона](../../docs/PROGRESS.md#r17).

[Далее: интерфейс E](web.md) · [Проверки G–H](verification.md) · [Вернуться к плану](../refactor.md)
