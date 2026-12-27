# Экран торгов и остальные маршруты · E

[План A–H](../refactor.md) · [Серверные контексты C–D](backend.md) · [Требования к интерфейсу](../interface.md#screens) · [Проверки G–H](verification.md)

Сначала перенести карточку лота: в ней одновременно важны полномочия, срок, версия цены и деньги. Затем применить те же границы к каталогу, редактору, кабинету и операциям компании. После каждого переноса проверить доступ и исход команды при потере сети.

<a id="e1"></a>

## E1. Маршруты и первый ответ

[Гостевые страницы](../../apps/web/app/%28auth%29) и [рабочие страницы](../../apps/web/app/%28platform%29) имеют отдельные layouts. [Провайдеры](../../apps/web/app/_providers) связывают сессию, компанию и экран. Правило выбора компании и примеры отказов — в [сценарии двух вкладок](../organizations/active-organization.md).

1. [Проверить сессию и членство](../../apps/web/app/_providers/page-context.tsx#L51) для `?org=` до чтения данных. [Серверный клиент](../../apps/web/src/shared/api/server.ts) передаёт только cookie сессии на настроенный внутренний адрес. Защищённые операции повторно проверяются в API.
2. При действующем выборе загрузить [каталог и категории](../../apps/web/src/views/marketplace/server.ts) либо [карточку](../../apps/web/src/views/auction-details/server.ts). Кеш каталога ограничен текущим запросом. Имя лота доступно до выполнения JavaScript. В браузере не должно быть второго начального чтения каталога.
3. При отсутствии `org` открыть только разрешённую часть страницы. [Восстановить выбор](../../apps/web/src/entities/organization/model/active-organization.ts#L11) из данных вкладки, проверив членство. Если сохранённого выбора нет, автоматически подходит только единственная компания. При чужом `org` не подставлять другую организацию.
4. В [dev](../../tests/e2e/dev-ssr.mjs) и [standalone](../../tests/e2e/organization-context.mjs#L91) проверить первый ответ. Отдельно проверить отсутствие чужих данных в HTML и RSC, [обновление после подписки](../../tests/e2e/organization-context.mjs#L174), перезагрузку и смену пользователя. [Результат F6](../refactor.md#f6).

## E2. Экраны и виджеты

В [App Router](../../apps/web/app) остаются URL, layouts, загрузка и обработка ошибок. Роль страниц FSD выполняют [views](../../apps/web/src/views). Экран связывает данные с виджетами, а отдельное действие отвечает за одно намерение пользователя.

| Экран | Что собрать | Приёмка |
| --- | --- | --- |
| [Карточка](../../apps/web/src/views/auction-details) | [Панель торгов](../../apps/web/src/widgets/trading-panel), [история](../../apps/web/src/widgets/auction-history), [итог](../../apps/web/src/widgets/deal-summary) | [Смена лидера](../auctions/place-bid/acceptance.md) и [закрытие](../auctions/close-auction.md) видны участникам с учётом их прав |
| [Каталог](../../apps/web/src/views/marketplace) и [кабинет](../../apps/web/src/views/workspace) | [Список лотов](../../apps/web/src/widgets/market-catalog), [фильтры](../../apps/web/src/features/filter-auctions), выбранная компания | [Поиск, цена и курсор](../auctions/catalog.md) сохраняют контекст |
| [Редактор](../../apps/web/src/views/auction-editor) | [Форма](../../apps/web/src/widgets/lot-editor), создание и частичное обновление | [Очистка и конфликт версий](../auctions/lifecycle.md#draft) проверяются после повторного открытия |
| [Вход](../../apps/web/src/views/auth), [приглашение](../../apps/web/src/views/invitation), [создание](../../apps/web/src/views/organization-create) и [управление компанией](../../apps/web/src/views/organization) | [Шапка](../../apps/web/src/widgets/app-header) и [выбор компании](../../apps/web/src/features/switch-organization) | [Выход](../identity/session.md) и [отзыв роли](../organizations/membership.md) закрывают приватный доступ |
| [Кошелёк](../../apps/web/src/views/wallet), [уведомления](../../apps/web/src/views/notifications), [отчёты](../../apps/web/src/views/reports), [аудит](../../apps/web/src/views/audit) | [Сводка](../../apps/web/src/widgets/wallet-summary), [выписка](../../apps/web/src/widgets/wallet-statement), [лента](../../apps/web/src/widgets/notification-feed) | [Остатки](../ledger/reservations.md), [получатели](../notifications/inbox.md) и [период отчёта](../reporting/summary.md) соответствуют выбранной компании |

## E3. Команды

- [Ставка](../../apps/web/src/features/place-bid), [создание](../../apps/web/src/features/create-auction), [публикация](../../apps/web/src/features/publish-auction) и [отмена](../../apps/web/src/features/cancel-auction) используют [хранилище намерений](../../apps/web/src/shared/lib/command-intent.ts#L16). Пользователь, компания, операция и ресурс задают область повтора. Проверить тело и ключ после потери ответа, смены причины и перезагрузки. Срок защиты определяется [видом команды](../../docs/API.md#replay). [Результат F3](../refactor.md#f3).
- Для [редактирования](../../apps/web/src/features/edit-auction/model/build-draft-patch.ts) сопоставить ввод, отправленный PATCH и повторный GET. При конфликте версий сохранить ввод. Проверить [изменённые и очищенные поля](../../tests/e2e/draft-patch.mjs). [Результат F5](../refactor.md#f5).

## E4. Снимки, подписки и восстановление

[Сущности](../../apps/web/src/entities) задают модели чтения и способы сравнения версий. [Транспорт](../../apps/web/src/shared/api), [подписка](../../apps/web/src/shared/realtime) и [форматирование денег](../../apps/web/src/shared/lib/money.ts) доступны экранам через `shared`. [Сессия торгов](../../apps/web/src/views/auction-details/model/use-trading-session.ts) объединяет их для одного лота и компании.

После подтверждения подписки перечитать карточку и доступный пользователю кошелёк. Это закрывает промежуток между первым ответом и подпиской. [Планировщик](../../apps/web/src/views/auction-details/model/refresh-scheduler.ts) объединяет сигналы, держит один запрос снимка на контекст и отслеживает версии лота и кошелька раздельно. При отставании ответа требуется ещё одно чтение. [Слияние снимков](../../apps/web/src/views/auction-details/model/merge-snapshot.ts) сохраняет более свежие данные.

Проверить [непрерывный поток и потерю последнего сигнала](../realtime/recovery.md), возврат из офлайна и [остановку таймеров и подписки](../../apps/web/src/views/auction-details/model/use-trading-session.ts#L121). После смены компании поздний ответ не обновляет новый экран. [Результат F2](../refactor.md#f2).

## E5. Проверка границ и откат

Порядок зависимостей: `app → views → widgets → features → entities → shared`. Можно обращаться к любому нижнему слою. Между слайсами использовать публичный вход, например `@/features/place-bid`, внутри слайса — прямой относительный импорт. Соседние действия связывает виджет или экран. Серверный вход `server.ts` отделён от клиентского. [Настройка путей](../../apps/web/tsconfig.json#L19) и [Docker-сборка](../../infra/web.Dockerfile) охватывают `app` и `src`.

В `pnpm arch:check` [запрещённые примеры](../../tests/architecture/frontend-boundaries.test.mjs#L27) должны выявлять импорт вверх, доступ к внутреннему файлу соседнего слайса и попадание серверного модуля в клиентскую цепочку. Затем выполнить `pnpm test`, `pnpm test:dev` и `pnpm test:e2e`. Если первый ответ раскрывает данные или повтор меняет отправителя, остановить выпуск, вернуть совместимую сборку web и проверить контекст заново. Не отправлять сохранённые команды от имени другой компании.

[Замечания F1–F6](../refactor.md#f) · [Проверки G–H](verification.md) · [Решение о выборе организации](../../docs/decisions/0005-organization-ssr.md)
