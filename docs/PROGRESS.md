# Журнал проверок

[Порядок изменений](../specs/README.md) · [Сценарии](TRACEABILITY.md) · [Как повторить](TESTING.md)

[Остановка в 4.0-A](#r30) · [Смена индекса](#r29) · [Поисковая выдача](#r28)

[Отчёты и восстановление](#r27) · [Факты аналитики](#r26) · [Уведомления](#r25) · [Доставка и импорт](#r24) · [Журнал событий](#r23) · [Приёмка этапа 0 и B1](#r22) · [Сверка и матрица](#r21) · [Доступ и интерфейс](#r20) · [Входная проверка и B0](#r19) · [Приёмка 34 критериев v2](#r18) · [Нагрузка после рефакторинга](#r17). Результаты относятся к версиям в записях.

<a id="r01"></a>
## R01 · Запуск

`pnpm --dir apps/api test` и `pnpm test:smoke`: сборка с пустым `dist`, проверка графа зависимостей Nest, миграции и повторный запуск. При потере PostgreSQL liveness остаётся 200, readiness возвращает 503 и восстанавливается после запуска БД.

<a id="r02"></a>
## R02 · Изоляция

`env DATABASE_URL=postgresql://invalid.invalid/forbidden REDIS_URL=redis://invalid.invalid pnpm test:integration`: раннер использовал собственные контейнеры, случайные порты и реквизиты. Проверка CLI отказала при отсутствии явного адреса БД.

<a id="r03"></a>
## R03 · Транзакции

`pnpm --dir apps/api test` проверил границы зависимостей. `pnpm test:integration` подтвердил полный откат при сбое обязательной записи аудита или результата команды.

<a id="r04"></a>
## R04 · Доступ

`pnpm test:integration`: при двух одновременных погашениях приглашения членство создано один раз. После отзыва доступа сокет отключён. Полная проверка ролей — [R12](#r12).

<a id="r05"></a>
## R05 · Повтор команд

`pnpm test:integration`: 20 одновременных запросов с одним ключом создали один черновик. Проверены конфликт содержимого, повтор сохранённого отказа и замена просроченного ключа.

<a id="r06"></a>
## R06 · Журнал проводок

`pnpm test:integration` — [FIN-01 и FIN-06](../tests/integration/ledger/posting.test.cjs). Пустые, нулевые и несбалансированные операции отклонены. Две независимые сверки обнаружили расхождение на копейку, остаток остался неизменным.

<a id="r07"></a>
## R07 · Жизненный цикл лота

`pnpm test:integration` — [LOT-01, LOT-02, BID-03, FIN-02, FIN-03, FIN-04, FIN-05, FAIL-01](../tests/integration/auctions/golden.test.cjs). За шесть шагов зафиксированы восемь операций, шестнадцать строк, одна сделка. Сбой между снятием и установкой резерва полностью откатил смену лидера.

`pnpm --dir apps/api test` — [LOT-03](../libs/backend/auction/test/trading.test.cjs), формула продления и верхняя граница.

<a id="r08"></a>
## R08 · Расчёт и доставка

`pnpm test:integration` — FAIL-02: после отказа в ставке на просроченный лот [запущен отдельный процесс](../tests/integration/failures/restart-worker.test.cjs). Зафиксированы одна сделка, один SETTLE и пустая очередь. Две конкурирующие выборки не пересеклись; неверный токен не подтвердил и не отложил запись. `docker compose --profile '*' config --quiet`, `pnpm --dir apps/api test`, `pnpm docs:check` прошли. Сбой брокера и принудительная остановка между публикацией и подтверждением проверяются отдельно.

<a id="r09"></a>
## R09 · Контракт

`pnpm api:generate` и `pnpm api:check`: [OpenAPI](../libs/contracts/openapi.json) и типы [клиента](../libs/contracts/client.ts) синхронизированы. После добавления списка приглашений в R11 контракт содержит 36 операций.

<a id="r10"></a>
## R10 · Кабинеты и выписка

`pnpm test:integration` — [REP-01](../tests/integration/reporting/reports.test.cjs): три сессии, одна продажа на 110 000 ₽, у покупателей 100% и 0% побед. У отменённого и непроданного лотов сделок нет. Проверены граница периода, совпадение строк CSV с выпиской, курсоры, приватность сделки, повтор отметки о прочтении.

<a id="r11"></a>
## R11 · Интерфейс

`pnpm test:e2e` — [UI-01](../tests/e2e/auction-round.mjs) в Chromium: 390, 768 и 1440 px, клавиатура, возврат фокуса, сообщение о минимуме. Продавец исправил и опубликовал лот. Цена выросла с 100 000 до 110 000 ₽, последняя ставка продлила торги. Продавец и покупатели увидели результат. По второму лоту проведена сделка на 101,01 ₽, финансовая сверка после обеих сделок прошла.

<a id="r12"></a>
## R12 · Конкурентность и отказы

`env TF_RACE_SEED=430 pnpm test:race` — отдельный запуск всех шести гонок в чистом окружении прошёл.

`env TF_RACE_SEED=429 pnpm test:integration` — [RACE-01, RACE-02, RACE-03, RACE-04, RACE-05 и RACE-06](../tests/integration/auctions/races.test.cjs) по 20 серий на разных подключениях. Наблюдатель проверял состояние после commit. BID-01, BID-02 и IDEM-02: копейки, второй трейдер, нулевой остаток, конфликт ключа и повтор отказа после пополнения.

[AUTH-01, AUTH-02, AUTH-03, AUTH-04](../tests/integration/identity/access.test.cjs): чужие JSON, CSV и подписка недоступны, отозванный доступ закрыт, три запрета ставок проверены на активном лоте. В stdout и stderr процесса не нашлись контрольные секреты. Отдельно в Chromium проверен HTML чужого черновика.

[FAIL-03, FAIL-04](../tests/integration/failures/publisher-crash.test.cjs): остановка Redis, SIGKILL после публикации, внутри расчёта и после commit. Повтор после истечения аренды сохранил единственный расчёт, уведомления не удвоились.

`pnpm test:e2e` — [LIVE-01 и IDEM-01](../tests/e2e/auction-round.mjs): потеря ответа после commit, ставка конкурента, восстановление за 86 мс, повтор с тем же ключом без отката цены. Двадцать конкурентных повторов проверяет [BID-03](../tests/integration/auctions/golden.test.cjs). LIVE-02: после исправления повторного подключения перезапуск API вернул сокеты в эфир, потерянный последний сигнал компенсирован чтением за 14,677 с. LIVE-03: сумма в диалоге не выросла, итог доступен после возврата сети. Это единичные измерения на локальном стенде.

<a id="r13"></a>
## R13 · Наблюдаемость и нагрузка

`env TF_RACE_SEED=431 pnpm test:integration` — при выключенной трассировке проверены совпадение идентификатора в HTTP, аудите и событиях, а также деградация при остановке Redis. `pnpm api:check` — 36 операций. `docker compose --profile '*' config --quiet` и `pnpm test:observability` прошли: обе цели Prometheus доступны, выполнены запросы восьми панелей Grafana; Jaeger получил одну трассу со ставкой и двумя дочерними публикациями.

`pnpm test:load` — четыре [профиля](PERFORMANCE.md) на отдельных наборах. До разделения ролей БД: p95 каталога 10,09 мс, 3 000 принятых ставок на разных лотах с p95 341,80 мс, один резерв на горячем лоте, p95 расчёта 1 008 мс. Версии и проводки сошлись.

<a id="r14"></a>
## R14 · Развёртывание и восстановление

`pnpm test:smoke` — [OPS-01](../scripts/restore.mjs): запуск с пустым томом, проверка прав `tradeflow_app`, повтор миграций, три запуска seed и перезапуск с сохранением данных. `pg_dump -Fc` и `pg_restore --single-transaction` в отдельном контейнере, сверка до и после восстановления совпала. Искажение остатка на одну копейку в копии привело к ошибке FIN-02 только там. API сохранил liveness при остановке PostgreSQL, readiness вернулся после старта.

`pnpm test:dev`, `pnpm test:observability`, `pnpm test:e2e` — прошли с ограниченной ролью БД. В разработке проверены HTTP и проксирование WebSocket. В Chromium восстановление после потери ответа заняло 87 мс, после последнего потерянного события — 14,676 с.

<a id="r15"></a>
## R15 · Проверка архитектуры

`pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm format:check`, `pnpm api:check`, `pnpm docs:check`, `pnpm typecheck`, `pnpm test` и `pnpm build --skip-nx-cache` прошли локально с `NX_DAEMON=false NX_NO_CLOUD=true`. Сборка web использует production даже при `NODE_ENV=development` в локальном `.env`. Nx 24.2.1 пока не указывает TypeScript 7.1.2 в поддерживаемом диапазоне peer-зависимости. Все собственные пакеты используют этот компилятор.

Проверены [границы модулей](../tests/architecture/backend-boundaries.test.cjs), [графы API и worker](../tests/architecture/nest-graphs.test.cjs) и [правила ставок](../libs/backend/auction/test/trading.test.cjs). Worker не загружает HTTP-контроллеры. В API нет обработчика расчёта или публикации очереди.

`env TF_RACE_SEED=435 pnpm test:integration` — HTTP и права двух вкладок одной сессии, 20 серий RACE-01…06 и восстановление после остановки процессов. Обновление 0012 → 0013 сохранило данные BID-03; PostgreSQL отклонил 12 попыток нарушить ограничения.

`pnpm test:dev`, `pnpm test:smoke` и `pnpm test:observability` прошли, включая восстановление резервной копии и трассировку до обеих публикаций. `pnpm test:e2e` проверил два аукциона, продление и четыре состояния фоновых лотов. В Chromium восстановление после потери ответа заняло 35 мс, после последнего пропущенного события — 14,682 с. После браузерного прогона для ссылки из журнала проводок на аукцион задан явный `ON DELETE RESTRICT`; этот запрет проверен в интеграционном наборе.

`pnpm test:smoke` сверил все девять параметров [примера окружения](../.env.example) со значениями Compose и запустил стенд с этим файлом на случайном порту. Проверены настройки Nginx и API при `LOGIN_LIMIT=10` и при `LOGIN_LIMIT=17` в `pnpm test:observability`.

<a id="r16"></a>
## R16 · Исходное состояние перед выделением контекстов

26.12.2026. `git rev-parse HEAD` → `6a3f25d6b7dd1edd21f737424b80fdfbab305718`. `git status --short` показал локальные изменения: агрегат лота, правила проводки, транзакционные адаптеры и тесты. Сохраняем их. Это уже другая версия, чем опубликованный коммит.

`NX_DAEMON=false NX_NO_CLOUD=true pnpm test` — прошли API и web. `pnpm exec nx show projects --json` и `pnpm exec nx graph --file=/tmp/opencode/tf-v2-baseline.json` — три проекта без связей: `api`, `web`, `@tradeflow/contracts`. `env TF_RACE_SEED=438 pnpm test:integration` прошёл на локальных изменениях до переноса. В [GitHub Actions](https://github.com/97Dmitry/trade-flow/actions/runs/51879839616) оба задания завершились до первого шага. Локальные прогоны не подтверждают удалённый CI.

Исходные границы: запуск API, worker, CLI и миграций из одной сборки API. В PlaceBid и CloseAuction класс Trading блокировал кошельки через ledger, но резерв читал и менял репозиторий аукциона. Аудит и outbox использовали тот же менеджер. Запись уведомлений напрямую добавляла события в таблицу outbox. Политика времени жизни ключа зависела от имени операции в общей службе. Первыми проверяем отрицательные примеры зависимостей, затем разделяем регистрацию и запуск процессов, не меняя историю БД.

<a id="r17"></a>
## R17 · Контексты, серверный рендеринг и проверка рабочей копии

`git rev-parse HEAD` → `6a3f25d6b7dd1edd21f737424b80fdfbab305718`; `git status --short` показывает локальные изменения и новые файлы. Результаты относятся к рабочей копии. Публикации и удалённого запуска не было.

`NX_DAEMON=false NX_NO_CLOUD=true TF_RACE_SEED=444 pnpm test:integration` проверил ставку после переноса журнала, включая откат после RELEASE и после записи outbox. Повтор с `TF_RACE_SEED=445` проверил разделённые приложения, с `446` и `447` — восстановление расчёта и обработку ошибок на границе API. `NX_DAEMON=false NX_NO_CLOUD=true TF_RACE_SEED=449 pnpm test:race` проверил сохранение отказа OWN_AUCTION и повтор после изменения членства. Эти промежуточные прогоны не участвуют в доказательствах итоговой версии.

**Сверка архитектуры.** `pnpm exec nx show projects --json` и `pnpm exec nx graph --file=/tmp/opencode/tf-latest-graph.json` показали 13 проектов: четыре приложения, восемь серверных контекстов и контракты. В [карте](ARCHITECTURE.md) описаны фактические границы. Варианты имён: `views` выполняет роль страниц FSD, `AuctionCommands` объединяет команды продавца, `PgAuctionTransactions.bind` создаёт адаптеры одной транзакции, `lock` + `leader` читают лот для ставки, `recordBid` и `save` обновляют историю и лидера. Захват ключа и завершение команды — `PgIdempotencyStore.execute` и `saveResult`. Окно продления осталось равным 30 с.

При повторном независимом ревью обнаружены и исправлены потеря подписки продавца при публикации уже открытого черновика, гонка вступления в компанию продавца со ставкой, повтор команды при смене пользователя и обход границ через реэкспорт адаптера. История миграций и [контрольный раунд](../fixtures/auction-golden.json) сохранены.

**Удалённый CI.** `gh api repos/97Dmitry/trade-flow/actions/runs/51879839616/jobs` и annotations проверок `160396382610` и `160396382888`: у `security` и `verify` нет назначенного runner, выполнено 0 шагов. GitHub указал на оплату или лимит расходов. Журналы заданий недоступны, артефактов нет. Какое именно ограничение сработало и как завершились бы команды на GitHub, не установлено. На момент проверки более нового запуска ветки не было.

### Проверка от 26 декабря 2026 года

После `pnpm api:generate` и `pnpm docs:generate` проверили diff контракта и lockfile. В отдельную копию перенесли текущие файлы без `.git`, `.env`, зависимостей, кешей и результатов сборки. `node scripts/docs.mjs --version` в обеих копиях дал один отпечаток, указанный ниже. Команды запускались последовательно через [обёртку доказательств](../specs/evidence.md) с `CI=true NX_DAEMON=false NX_NO_CLOUD=true NX_SKIP_NX_CACHE=true NEXT_TELEMETRY_DISABLED=1 TF_RACE_SEED=448 TF_SCREENSHOTS=1 TMPDIR=/tmp/opencode`. Переменные подключения к БД и Redis не наследовались.

| Проверка | Команды и результат |
| --- | --- |
| F1 · локальная `security` | До установки зависимостей — [Gitleaks](../.github/workflows/ci.yml#L40) с дополнительным `--user "$(id -u):$(id -g)"` для чтения временного каталога: утечек не выявлено. `pnpm check:dependencies` — Trivy проверил 515 пакетов, 0 HIGH/CRITICAL. |
| F1 · локальная `verify` | `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm arch:check`, `pnpm api:check`, `pnpm docs:check`, `pnpm test`, `pnpm build --skip-nx-cache` — код 0. Анализ 442 файлов, 165/165 архитектурных тестов, 36 операций OpenAPI. |
| Транзакции | `pnpm test:integration`, `pnpm test:race` — 20 серий на отдельных соединениях. После сбоев за RELEASE и вставкой outbox независимое подключение подтвердило полный откат. Повтор дал один результат. `pnpm demo:proof` — 1 из 2 равных ставок, 1 RELEASE при смене лидера, 2 попытки закрытия, 1 сделка и 1 SETTLE на 105 000 ₽, 0 расхождений. |
| Эксплуатация | `pnpm test:smoke` — запуск Compose, повтор миграций, изоляция CLI, восстановление копии и обнаружение ошибки в 1 коп. `pnpm test:observability` — метрики, панели Grafana и связь ставки с публикациями в Jaeger. |
| F2 · обновления | `pnpm test` — управляемые часы, ответ за 10 мс, 600 событий за 18 с. После начального снимка 110 чтений, первое через 150 мс, максимальная задержка отображения 170 мс. `pnpm test:e2e` — восстановление за 88 мс, при утрате последнего сигнала за 13 705 мс. |
| F3 и F5 · команды | `pnpm test:e2e` — потеря ответов публикации и отмены после commit, повтор до обновления и после перезагрузки без повторного перехода, аудита и события. Очистка полей, конфликт двух редакторов, отказ публикации и публикация после исправления. В `pnpm test:integration` дополнительно проверен PATCH через HTTP. |
| F6 · контекст | `pnpm test:dev`, `pnpm test:e2e` — в dev и за Nginx проверен исходный серверный ответ. Браузерный сценарий проверил HTML и RSC, каталог без повторного запроса, сверку после подписки, две компании в разных вкладках одного сеанса, отправителей команд (422 и 201), отзыв доступа и смену пользователя. |
| F4 · нагрузка | Отдельный `pnpm test:load` — четыре [профиля](PERFORMANCE.md). Из 10 000 доступных карточек прочитана 3 641 уникальная. На горячем лоте 1 резерв при 100 равных ставках. Во всех профилях 0 расхождений. |

**Ограничения и следующий шаг.** Nx 24.2.1 не включает TypeScript 7.1.2 в заявленный диапазон совместимости. Локальные проверки с этой версией прошли. Для подтверждения удалённого CI владелец должен проверить Billing & plans; запуск на соответствующей ревизии требует отдельного поручения.

### Доказательства приёмки

```text
TF-RUN | sha256:e777e2d18761dd6f0508f6b421839926e6f0fe845222406c92eeb4554f5a9cf3 | pnpm test:integration | linux/x64 Node v26.15.1 WSL2, Docker Desktop, локальная копия без кешей, PostgreSQL 18, Redis 8 | pass | FIN-01 FIN-02 FIN-03 FIN-04 FIN-05 FIN-06 AUTH-01 AUTH-02 AUTH-03 AUTH-04 LOT-01 LOT-02 BID-01 BID-02 BID-03 IDEM-01 IDEM-02 RACE-01 RACE-02 RACE-03 RACE-04 RACE-05 RACE-06 FAIL-01 FAIL-02 FAIL-03 FAIL-04 REP-01 | ["tests/integration/ledger/reconciliation.test.cjs#main","tests/integration/ledger/posting.test.cjs#checkPosting","tests/integration/auctions/golden.test.cjs#main","tests/integration/failures/transaction-rollback.test.cjs#rollback","tests/integration/contracts/http.test.cjs#run","tests/integration/identity/invitations.test.cjs#checkInvitations","tests/integration/identity/access.test.cjs#checkAccess","tests/integration/auctions/races.test.cjs#boundaries","tests/integration/auctions/races.test.cjs#wallets","tests/integration/auctions/races.test.cjs#cross","tests/integration/auctions/races.test.cjs#waitPastDeadline","tests/integration/auctions/races.test.cjs#closing","tests/integration/auctions/races.test.cjs#cancel","tests/integration/failures/restart-worker.test.cjs#restartWorker","tests/integration/failures/publisher-crash.test.cjs#recover","tests/integration/failures/publisher-crash.test.cjs#outage","tests/integration/reporting/reports.test.cjs#reports"]
TF-RUN | sha256:e777e2d18761dd6f0508f6b421839926e6f0fe845222406c92eeb4554f5a9cf3 | pnpm test:smoke | linux/x64 Node v26.15.1 WSL2, Docker Desktop, локальная копия без кешей, PostgreSQL 18, Redis 8 | pass | FIN-01 OPS-01 | ["tests/integration/database/role.test.cjs#verify","scripts/restore.mjs#verifyRestore"]
TF-RUN | sha256:e777e2d18761dd6f0508f6b421839926e6f0fe845222406c92eeb4554f5a9cf3 | pnpm test | linux/x64 Node v26.15.1 WSL2, Docker Desktop, локальная копия без кешей, PostgreSQL 18, Redis 8 | pass | LOT-03 | ["libs/backend/auction/test/trading.test.cjs#LOT-03: 31, 30, 8 секунд и жёсткая граница"]
TF-RUN | sha256:e777e2d18761dd6f0508f6b421839926e6f0fe845222406c92eeb4554f5a9cf3 | pnpm test:e2e | linux/x64 Node v26.15.1 WSL2, Docker Desktop, локальная копия без кешей, PostgreSQL 18, Redis 8 | pass | IDEM-01 LIVE-01 LIVE-02 LIVE-03 UI-01 | ["tests/e2e/auction-round.mjs#exercise"]
```

<a id="r18"></a>

## R18 · Правила по сценариям и повторная приёмка · 26 декабря 2026 года

**Версия.** `6a3f25d` с локальными изменениями. [Правила](../specs/README.md) теперь находятся рядом с примерами и отказами. Все 34 ID и их якоря сохранены в [критериях приёмки](../specs/acceptance.md). Генератор читает критерии без привязки к номерам глав. До добавления результатов этой версии он показал 0 из 34. [Инженерная документация](README.md) и [планы A–H](../specs/refactor.md) читаются независимо от исходного поручения. Пять [решений](ARCHITECTURE.md#decisions) перенесены в `docs/decisions/`: прежним номерам `0008`–`0012` по порядку соответствуют `0001`–`0005`. Нумерация миграций сохранена.

**Приёмка.** Команды ниже выполнялись последовательно через [обёртку](../specs/evidence.md). В каждой строке отчёта сохранены точные ID и проверенные сценарии.

```sh
for check in test test:integration test:smoke test:e2e; do
  env -u DATABASE_URL -u REDIS_URL CI=true NX_DAEMON=false NX_NO_CLOUD=true \
    NX_SKIP_NX_CACHE=true NEXT_TELEMETRY_DISABLED=1 TF_RACE_SEED=450 TMPDIR=/tmp/opencode \
    node scripts/evidence.mjs 'Локальная копия, без кеша Nx, Docker Desktop, PostgreSQL 18, Redis 8' pnpm "$check" || break
done
node scripts/evidence.mjs --report
```

Четыре команды завершились с кодом 0. Пройдены 20 серий RACE-01…06, проверки отката, повторной доставки и восстановления. В браузере LIVE-01 занял 88 мс, LIVE-02 при потере последнего сигнала — 13 231 мс. В [полном раунде BID-03](../specs/auctions/place-bid/acceptance.md#golden) А выиграл за 110 000 ₽. В отдельном `pnpm demo:proof` лот продан за 105 000 ₽: одна сделка, один `SETTLE`, ноль расхождений.

**Проверки документации и кода.** `pnpm lint`, `pnpm format:check`, `pnpm typecheck` (22 задачи), `pnpm api:check` (36 операций), `pnpm arch:check` (442 файла, 166 тестов), `node --test tests/architecture/docs.test.mjs tests/architecture/docs-evidence.test.mjs tests/architecture/evidence.test.mjs` (17 тестов) и `git diff --check` прошли.

**Независимость документации.** В копии без исходного поручения [Gitleaks](../.github/workflows/ci.yml#L40) с `--pull=never --network none --cap-drop=ALL --user "$(id -u):$(id -g)"` не обнаружил утечек. При первой проверке общая ссылка на `node_modules` нарушила локальные пути зависимостей. Рабочая копия восстановлена командой `pnpm install --offline --frozen-lockfile`. Для повторной проверки у каждой копии свой `node_modules`. Отпечатки `node scripts/docs.mjs --version` совпали. Повторный `pnpm docs:generate` дал тот же `sha256sum docs/TRACEABILITY.md`, `pnpm docs:check` проверил 48 документов.

**Ограничения и следующий шаг.** В [правилах интерфейса](../specs/interface.md) есть пометка «Учебные средства» на экранах с суммами. В коде и на [снимке карточки](screens/bidding.png) её нет. UI-01 этого не проверяет. Следующий шаг — добавить пометку и браузерную проверку. Нагрузочный тест и удалённый CI в R18 не запускались.

### Доказательства приёмки

```text
TF-RUN | sha256:625fdbb3e9e3738aa087f8cdae0e199fc4e0c1c958f6fcc6c1d7d37a0f37d61a | pnpm test:integration | linux/x64 Node v26.15.1 Локальная копия, без кеша Nx, Docker Desktop, PostgreSQL 18, Redis 8 | pass | FIN-01 FIN-02 FIN-03 FIN-04 FIN-05 FIN-06 AUTH-01 AUTH-02 AUTH-03 AUTH-04 LOT-01 LOT-02 BID-01 BID-02 BID-03 IDEM-01 IDEM-02 RACE-01 RACE-02 RACE-03 RACE-04 RACE-05 RACE-06 FAIL-01 FAIL-02 FAIL-03 FAIL-04 REP-01 | ["tests/integration/ledger/reconciliation.test.cjs#main","tests/integration/ledger/posting.test.cjs#checkPosting","tests/integration/auctions/golden.test.cjs#main","tests/integration/failures/transaction-rollback.test.cjs#rollback","tests/integration/contracts/http.test.cjs#run","tests/integration/identity/invitations.test.cjs#checkInvitations","tests/integration/identity/access.test.cjs#checkAccess","tests/integration/auctions/races.test.cjs#boundaries","tests/integration/auctions/races.test.cjs#wallets","tests/integration/auctions/races.test.cjs#cross","tests/integration/auctions/races.test.cjs#waitPastDeadline","tests/integration/auctions/races.test.cjs#closing","tests/integration/auctions/races.test.cjs#cancel","tests/integration/failures/restart-worker.test.cjs#restartWorker","tests/integration/failures/publisher-crash.test.cjs#recover","tests/integration/failures/publisher-crash.test.cjs#outage","tests/integration/reporting/reports.test.cjs#reports"]
TF-RUN | sha256:625fdbb3e9e3738aa087f8cdae0e199fc4e0c1c958f6fcc6c1d7d37a0f37d61a | pnpm test:smoke | linux/x64 Node v26.15.1 Локальная копия, без кеша Nx, Docker Desktop, PostgreSQL 18, Redis 8 | pass | FIN-01 OPS-01 | ["tests/integration/database/role.test.cjs#verify","scripts/restore.mjs#verifyRestore"]
TF-RUN | sha256:625fdbb3e9e3738aa087f8cdae0e199fc4e0c1c958f6fcc6c1d7d37a0f37d61a | pnpm test | linux/x64 Node v26.15.1 Локальная копия, без кеша Nx, Docker Desktop, PostgreSQL 18, Redis 8 | pass | LOT-03 | ["libs/backend/auction/test/trading.test.cjs#LOT-03: 31, 30, 8 секунд и жёсткая граница"]
TF-RUN | sha256:625fdbb3e9e3738aa087f8cdae0e199fc4e0c1c958f6fcc6c1d7d37a0f37d61a | pnpm test:e2e | linux/x64 Node v26.15.1 Локальная копия, без кеша Nx, Docker Desktop, PostgreSQL 18, Redis 8 | pass | IDEM-01 LIVE-01 LIVE-02 LIVE-03 UI-01 | ["tests/e2e/auction-round.mjs#exercise"]
```

<a id="r19"></a>

## R19 · 26.12.2026 · 0-A, входная проверка и B0

BASE-01. HEAD `42162f64d4606ba0814ce2bdffb15c4ab3861984`, отслеживаемых изменений на входе нет, два локальных файла поручений. `pnpm install --frozen-lockfile`, `node scripts/docs.mjs --version` (совпадает с R18), `pnpm exec nx show projects --json` (13 проектов). Последняя миграция 0013, решение 0005. Node v26.15.1, pnpm 12.30.1, Nx 24.2.1.

Локально пройдены `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm arch:check` (166), `pnpm api:check` (36), `pnpm docs:check` (48 документов, 34 ID), `pnpm test`, `pnpm build --skip-nx-cache`, `pnpm test:integration`, `pnpm demo:proof` (105 000 ₽, один расчёт, расхождений нет), `pnpm test:smoke`, `pnpm test:e2e`. `CI=true NX_DAEMON=false NX_NO_CLOUD=true NX_SKIP_NX_CACHE=true NEXT_TELEMETRY_DISABLED=1 TF_RACE_SEED=451`, без внешних URL БД и Redis. В `security` проверены actionlint 1.7.12, Gitleaks на копии отслеживаемых файлов и `node scripts/scan-dependencies.mjs` (Trivy, 515 пакетов, 2 графа, 0 HIGH/CRITICAL).

GitHub Actions [51908962906](https://github.com/97Dmitry/trade-flow/actions/runs/51908962906), попытка 1 на том же SHA: `verify` 160489550963 и `security` 160489551207 — **заблокировано** до назначения runner, шагов 0, артефактов и логов нет. Аннотация обоих заданий: “The job was not started because recent account payments have failed or your spending limit needs to be increased. Please check the 'Billing & plans' section in your settings”. [Действие владельца](RUNBOOK.md#runner). Удалённая проверка остаётся открытой.

[B0](evidence/performance.md#b0) — `python3 artifacts/baseline.py` в архиве исходного SHA с локальными измерителями для `scripts/load.mjs`. Первая попытка остановилась до нагрузки при загрузке измерителя. После исправления пути все четыре профиля прошли сверку. Сырые результаты — `artifacts/B0/`. Следующий шаг — 0-B, повторная проверка роли и видимость маркировки.

<a id="r20"></a>

## R20 · 26.12.2026 · 0-B, доступ к компании и учебные суммы

BASE-02…04, UI-01, AUTH-01/02/04. На исходной реализации пять из 11 новых проверок доступа выявили ошибки. После правок `pnpm --filter @tradeflow/web test` (44/44), `pnpm --filter @tradeflow/web typecheck` и `pnpm lint` прошли. Первый `pnpm test:dev` потерял соединение на подготовке данных; первый `TF_SCREENSHOTS=1 pnpm test:e2e` обнаружил отсутствие маркировки в RSC. После закрытия соединения проверки готовности и передачи серверного компонента обе команды прошли.

В [браузере](../tests/e2e/session-context.mjs) проверены прямой вход TRADER без чтения сводки и перезагрузок, возврат к торгам, неизвестный отказ, две вкладки, выход и отзыв через API. Смена OWNER → TRADER воспроизводится [фикстурой одноразового стенда](../tests/support/smoke-membership.mjs): публичное изменение роли владельца по-прежнему запрещено. Пометка видима на 390, 768 и 1440 px и в подтверждении. Обновлены [ставка](screens/bidding.png) и [исход](screens/result.png). Восстановление после обрыва — 45 мс, после пропущенного сигнала — 13 734 мс. Следующий шаг — 0-C, плановая сверка и расширение проверок графа и матрицы.

<a id="r21"></a>

## R21 · 26.12.2026 · 0-C, координация и доказательства

Версия `sha256:39b353de11d7b2bcf545ca7fe76eee00f3df5d89544953e11212185ad34d9297`. BASE-05: до исправления второй процесс тоже начинал обход. После миграции 0014 два запуска `env -u DATABASE_URL -u REDIS_URL CI=true NX_DAEMON=false NX_NO_CLOUD=true node tests/support/isolated-runner.cjs --schedule` прошли на отдельных стендах. [Два процесса](../tests/integration/ledger/schedule.test.cjs) проверили остановку владельца, восстановление, обход дольше минуты, одновременную ставку и закрытие, раздельные исходы ошибки и двух расхождений FIN-02. Второй запуск дополнительно проверил удаление записи возрастом 31 сутки. [Координация и откат](decisions/0006-ledger-schedule.md).

BASE-06, BASE-07: `pnpm build:server`, `pnpm lint`, `env CI=true NX_DAEMON=false NX_NO_CLOUD=true pnpm arch:check` (175/175), `pnpm docs:generate` (41 критерий). Проверены [граф](../tests/architecture/nx-graph.test.mjs), [история R17 и R18](../tests/architecture/docs.test.mjs), различие профилей, реальные события `go test -json -count=1` с `-race` и без него на локальном примере. При пропуске или ошибке подтверждения нет. Декодер событий проверяется отдельно после появления схем. Следующий шаг — B1 и повторная приёмка ядра.

<a id="r22"></a>

## R22 · 26.12.2026 · 0-D, повторная приёмка и B1

`env -u DATABASE_URL -u REDIS_URL CI=true NX_DAEMON=false NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1 NX_SKIP_NX_CACHE=true TF_RACE_SEED=452 TMPDIR=/tmp/opencode TF_ENVIRONMENT='Docker Desktop, PostgreSQL 18, Redis 8, изолированные стенды' pnpm platform:check --through 0` — 14 из 14 команд, включая проверку сборки, 20 серий RACE, оба раунда (105 000 и 110 000 ₽), восстановление, SSR и браузер. После обрыва сеть восстановила экран за 88 мс, после пропуска сигнала — за 14 223 мс. [B1](evidence/performance.md#b1): все четыре набора ID совпали с B0, нарушений FIN нет. Локальный результат BASE-01 не меняет [статус GitHub](#r19). Следующий шаг — 3.0-A, проверка общей транзакции при записи фактов.

```text
TF-RUN | sha256:3bdf8706f66baa337a6ac28cbc384183b6951c796127cf47be341322b47e422d | pnpm test:integration | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, изолированные стенды | pass | FIN-01 FIN-02 FIN-03 FIN-04 FIN-05 FIN-06 AUTH-01 AUTH-02 AUTH-03 AUTH-04 LOT-01 LOT-02 BID-01 BID-02 BID-03 IDEM-01 IDEM-02 RACE-01 RACE-02 RACE-03 RACE-04 RACE-05 RACE-06 FAIL-01 FAIL-02 FAIL-03 FAIL-04 REP-01 BASE-05 BASE-08 | ["tests/integration/ledger/reconciliation.test.cjs#main","tests/integration/ledger/posting.test.cjs#checkPosting","tests/integration/auctions/golden.test.cjs#main","tests/integration/failures/transaction-rollback.test.cjs#rollback","tests/integration/contracts/http.test.cjs#run","tests/integration/identity/invitations.test.cjs#checkInvitations","tests/integration/identity/access.test.cjs#checkAccess","tests/integration/auctions/races.test.cjs#boundaries","tests/integration/auctions/races.test.cjs#wallets","tests/integration/auctions/races.test.cjs#cross","tests/integration/auctions/races.test.cjs#waitPastDeadline","tests/integration/auctions/races.test.cjs#closing","tests/integration/auctions/races.test.cjs#cancel","tests/integration/failures/restart-worker.test.cjs#restartWorker","tests/integration/failures/publisher-crash.test.cjs#recover","tests/integration/failures/publisher-crash.test.cjs#outage","tests/integration/reporting/reports.test.cjs#reports","tests/integration/ledger/schedule.test.cjs#verifySchedule"]
TF-RUN | sha256:3bdf8706f66baa337a6ac28cbc384183b6951c796127cf47be341322b47e422d | pnpm test:smoke | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, изолированные стенды | pass | FIN-01 OPS-01 BASE-08 | ["tests/integration/database/role.test.cjs#verify","scripts/restore.mjs#verifyRestore"]
TF-RUN | sha256:3bdf8706f66baa337a6ac28cbc384183b6951c796127cf47be341322b47e422d | pnpm test:e2e | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, изолированные стенды | pass | AUTH-01 AUTH-02 AUTH-04 IDEM-01 LIVE-01 LIVE-02 LIVE-03 UI-01 BASE-02 BASE-03 BASE-04 | ["tests/e2e/session-context.mjs#verifyReportAccess","tests/e2e/session-context.mjs#revokeOnFocus","tests/e2e/session-context.mjs#verifySessionContext","tests/e2e/auction-round.mjs#exercise","tests/e2e/auction-round.mjs#fits"]
TF-RUN | sha256:3bdf8706f66baa337a6ac28cbc384183b6951c796127cf47be341322b47e422d | pnpm test | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, изолированные стенды | pass | LOT-03 BASE-03 | ["libs/backend/auction/test/trading.test.cjs#LOT-03: 31, 30, 8 секунд и жёсткая граница","apps/web/test/session-focus.test.mjs#BASE-03: неизвестный 403 скрывает данные до проверки и отменяет запоздалый ответ","apps/web/test/session-access.test.mjs#BASE-03: отказ операции не сбрасывает другую компанию и не перезагружает вкладку"]
TF-RUN | sha256:3bdf8706f66baa337a6ac28cbc384183b6951c796127cf47be341322b47e422d | pnpm arch:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, изолированные стенды | pass | BASE-01 BASE-06 BASE-07 BASE-08 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда"]
TF-RUN | sha256:3bdf8706f66baa337a6ac28cbc384183b6951c796127cf47be341322b47e422d | pnpm test:load | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, изолированные стенды | pass | BASE-08 | ["scripts/load.mjs#verifyBaseline"]
TF-RUN | sha256:3bdf8706f66baa337a6ac28cbc384183b6951c796127cf47be341322b47e422d | pnpm demo:proof | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, изолированные стенды | pass | BASE-08 | ["tests/demo/demo-proof.cjs#main"]
```

<a id="r23"></a>

## R23 · 26.12.2026 · 3.0-A. Атомарная запись событий

`pnpm events:check` проверил семь схем, четыре канала и читатель TypeScript. `node tests/support/isolated-runner.cjs --facts` до миграции завершился `42P01`. После `0015` пройдены `--facts` и `--recipients`: 20 копий одной ставки оставили один `BidAccepted`, времена и ID сверены с БД. При конкуренции двух лотов за общий счётчик его номер после отката перешёл второй транзакции. Проверены все пять видов уведомлений. Ошибка в первой тестовой выборке (покупатель состоял у продавца, ожидаемый отказ 403) исправлена в составе участников.

`env -u DATABASE_URL -u REDIS_URL CI=true NX_DAEMON=false NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1 NX_SKIP_NX_CACHE=true TF_RACE_SEED=453 TMPDIR=/tmp/opencode node scripts/evidence.mjs 'Docker Desktop, PostgreSQL 18, Redis 8, изолированные стенды' pnpm test:integration` и с тем же окружением `pnpm test:smoke` прошли. Проверены три остановки процесса при расчёте, 20 серий гонок, роль приложения и восстановление базового стенда. Kafka не запускалась. Следующая проверка — доставка при отказе брокера и повторный импорт на непустом стенде.

```text
TF-RUN | sha256:da069d7de94bd94301fe4f3363feb47f941ed62adbb213823e509ef01b2652df | pnpm test:integration | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, изолированные стенды | pass | EV-01 EV-02 | ["tests/integration/failures/transaction-rollback.test.cjs#rollback","tests/integration/events/recipients.test.cjs#recipients","tests/integration/auctions/golden.test.cjs#main","tests/integration/failures/publisher-crash.test.cjs#outage"]
TF-RUN | sha256:da069d7de94bd94301fe4f3363feb47f941ed62adbb213823e509ef01b2652df | pnpm test:smoke | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, изолированные стенды | pass | OPS-01 | ["scripts/restore.mjs#verifyRestore"]
```

<a id="r24"></a>

## R24 · 26.12.2026 · 3.0-B, Kafka и обновление с v2

EV-01…09 прошли на одной ревизии. Без Kafka ставка вернула HTTP 201. После остановки relay между ACK и отметкой в PostgreSQL физический повтор получил другой offset, `eventId` сохранился. В проверке девять записей журнала и одна сделка `4acfe2d5-49de-4176-a4f8-1d6dd5297625`. Ошибка DLQ удержала позицию до записи указателя. При утрате диапазона выполнен новый экспорт и запуск отдельной группы. Эффект потребителя в этой проверке сравнивался в памяти. Отдельные хранилища проверяются на следующих этапах.

На схеме `0013` в [тестовом процессе](../tests/support/legacy-trades.cjs) создано четыре лота. Обновление и повторный импорт сохранили продление, действующий резерв и ID обеих сделок. Подмена архива отвергнута. [Версии и ограничения](evidence/compatibility.md) · [План SQL и окно повтора](decisions/0008-kafka-delivery.md).

Для пяти команд ниже использован префикс `env -u DATABASE_URL -u REDIS_URL CI=true NX_DAEMON=false NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1 NX_SKIP_NX_CACHE=true TF_RACE_SEED=454 TMPDIR=/tmp/opencode node scripts/evidence.mjs 'Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5'`. Также прошли `pnpm check:go`, `pnpm lint`, `node tools/architecture/check.mjs`, `node --test tests/architecture/*.test.*`, `node tests/support/broker.cjs` и `node tests/support/broker.cjs 3`. Внешний CI не запускался.

`TF_STACK=gateb PROXY_PORT=28091 pnpm stack:up events`, затем с тем же `TF_STACK`: `pnpm stack:status`, `pnpm events:bootstrap`, `pnpm events:verify`, `pnpm events:export --consumer analytics`, `pnpm events:bootstrap-data --consumer analytics --generation g001 --archive <archive> --hash <hash>` и `pnpm stack:down`. Создано 12 топиков; на пустом стенде снимок подготовлен (`staged`, 0 частей), тома сохранены. Следующий шаг — передать обезличенный сигнал ленты отдельному процессу и проверить откат.

```text
TF-RUN | sha256:36f4099f48377ba5c7eb2bdedfd05366dad7908dcbe8f81b1cdede5f659e2af6 | pnpm test:events | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5 | pass | EV-03 EV-04 EV-05 EV-06 EV-08 EV-09 | ["tests/integration/events/events.test.cjs#brokerOutage","tests/integration/events/events.test.cjs#ackCrash","tests/integration/events/events.test.cjs#ordering","tests/integration/events/recovery.cjs#quarantine","tests/integration/events/archive.test.cjs#upgrade","tests/integration/events/recovery.cjs#lostRange"]
TF-RUN | sha256:36f4099f48377ba5c7eb2bdedfd05366dad7908dcbe8f81b1cdede5f659e2af6 | pnpm events:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5 | pass | EV-07 | ["tests/contracts/events/events.test.mjs#EV-07: канонические суммы, версии, закрытый документ и совместимый читатель"]
TF-RUN | sha256:36f4099f48377ba5c7eb2bdedfd05366dad7908dcbe8f81b1cdede5f659e2af6 | pnpm test:go:contracts | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5 | pass | EV-07 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility"]
TF-RUN | sha256:36f4099f48377ba5c7eb2bdedfd05366dad7908dcbe8f81b1cdede5f659e2af6 | pnpm test:go:race | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5 | pass | EV-07 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility"]
TF-RUN | sha256:36f4099f48377ba5c7eb2bdedfd05366dad7908dcbe8f81b1cdede5f659e2af6 | pnpm test:integration | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5 | pass | EV-01 EV-02 | ["tests/integration/failures/transaction-rollback.test.cjs#rollback","tests/integration/events/recipients.test.cjs#recipients","tests/integration/auctions/golden.test.cjs#main","tests/integration/failures/publisher-crash.test.cjs#outage"]
```

<a id="r25"></a>

## R25 · 26.12.2026 · 3.0-C, повторная доставка уведомлений

На одной версии прошли EV-01…09 и NT-01…03. После остановки потребителя между записью и ACK и недоступности Redis осталась одна строка ленты с прежним `readAt`. Сигнал доставлен за две попытки. Попытки прочитать чужую ленту и изменить чужую запись вернули 404. Проверен [возврат к прежнему транспорту](runbooks/notification-delay.md).

В первом прогоне проверка старой структуры проекта захватывала новое приложение, а проверка 401 могла получить запоздалый ответ предыдущей сессии. Уточнены состав фикстуры и связь ответа с конкретным запросом после повторного входа. Повторно прошли `pnpm arch:check`, `pnpm test:dev`, `pnpm test:e2e` и шесть команд ниже с префиксом `env -u DATABASE_URL -u REDIS_URL CI=true NX_DAEMON=false NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1 NX_SKIP_NX_CACHE=true TF_RACE_SEED=456 TMPDIR=/tmp/opencode node scripts/evidence.mjs 'Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5'`.

На стенде `TF_STACK=gateb` выполнены `pnpm stack:up events`, `pnpm stack:status`, `pnpm stack:down`. Очередь и карантин пусты, тома сохранены. Внешний CI не запускался. Следующий шаг — сверить факты сделки с аналитической проекцией.

```text
TF-RUN | sha256:ae020af76bf13fb4cd6ff96887dd0a4382c9b85fc7af74e16d9787d964d3603e | pnpm test:events | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5 | pass | EV-03 EV-04 EV-05 EV-06 EV-08 EV-09 | ["tests/integration/events/events.test.cjs#brokerOutage","tests/integration/events/events.test.cjs#ackCrash","tests/integration/events/events.test.cjs#ordering","tests/integration/events/recovery.cjs#quarantine","tests/integration/events/archive.test.cjs#upgrade","tests/integration/events/recovery.cjs#lostRange"]
TF-RUN | sha256:ae020af76bf13fb4cd6ff96887dd0a4382c9b85fc7af74e16d9787d964d3603e | pnpm events:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5 | pass | EV-07 | ["tests/contracts/events/events.test.mjs#EV-07: канонические суммы, версии, закрытый документ и совместимый читатель"]
TF-RUN | sha256:ae020af76bf13fb4cd6ff96887dd0a4382c9b85fc7af74e16d9787d964d3603e | pnpm test:go:contracts | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5 | pass | EV-07 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility"]
TF-RUN | sha256:ae020af76bf13fb4cd6ff96887dd0a4382c9b85fc7af74e16d9787d964d3603e | pnpm test:go:race | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5 | pass | EV-07 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility"]
TF-RUN | sha256:ae020af76bf13fb4cd6ff96887dd0a4382c9b85fc7af74e16d9787d964d3603e | pnpm test:integration | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5 | pass | EV-01 EV-02 NT-01 NT-03 | ["tests/integration/failures/transaction-rollback.test.cjs#rollback","tests/integration/events/recipients.test.cjs#recipients","tests/integration/auctions/golden.test.cjs#main","tests/integration/failures/publisher-crash.test.cjs#outage","tests/integration/identity/access.test.cjs#checkAccess"]
TF-RUN | sha256:ae020af76bf13fb4cd6ff96887dd0a4382c9b85fc7af74e16d9787d964d3603e | pnpm test:notifications | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5 | pass | NT-01 NT-02 NT-03 | ["tests/integration/notifications/notifications.test.cjs#crash","tests/integration/notifications/notifications.test.cjs#recover","tests/integration/notifications/notifications.test.cjs#rollback"]
```

<a id="r26"></a>

## R26 · 26.12.2026 · 3.1-A, сверка сделок в ClickHouse

AN-01…04. После `SIGKILL` между вставкой и подтверждением позиции, повторной доставки и импорта 18 строк дали три ставки, одну сделку `a8308047-6ffd-4c32-b411-ed7dc67d55b2` на 11 000 000 копеек и доли 100%, 0%, `null`. Другая сделка за ту же цену удвоила оборот. Конфликт суммы одного ID остановил сверку. Проверены опережающий расчёт, поздняя версия, пересечение с неполной историей и повтор через карантин при неподдерживаемой версии 88. [Решение](decisions/0009-analytics-facts.md).

Обе команды ниже запускались с префиксом `env -u DATABASE_URL -u REDIS_URL CI=true NX_DAEMON=false NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1 NX_SKIP_NX_CACHE=true TF_RACE_SEED=457 TMPDIR=/tmp/opencode GOTOOLCHAIN=local GOTELEMETRY=off node scripts/evidence.mjs 'Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8'`. Этот прогон проверяет отчёт через CLI. Следующий шаг — доступ через NestJS, интерфейс и смена поколений.

```text
TF-RUN | sha256:6d47d1e5802506d2117305499a53b833b8422d43f5ef67e4a09374da231da325 | pnpm test:analytics | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8 | pass | AN-01 AN-02 AN-03 AN-04 | ["tests/integration/analytics/analytics.test.cjs#golden","tests/integration/analytics/analytics.test.cjs#restart","tests/integration/analytics/analytics.test.cjs#incident","tests/integration/analytics/analytics.test.cjs#conflicts","tests/integration/analytics/analytics.test.cjs#reorder"]
TF-RUN | sha256:6d47d1e5802506d2117305499a53b833b8422d43f5ef67e4a09374da231da325 | pnpm test:go:race | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8 | pass | AN-02 | ["tradeflow.local/analytics/internal/ingestion#TestPrefix"]
```

<a id="r27"></a>

## R27 · 26.12.2026 · 3.1-B, выдача владельцу и смена поколения

AN-01…08. В интеграционном прогоне обе группы получили три ставки и одну сделку на 11 000 000 копеек. Контрольные отчёты совпали с PostgreSQL при перестройке, переключении и откате. Из трёх ставок одна попала в последние 30 секунд; при отсутствии всех трёх прежних сроков доля `null`. После отзыва роли ответ 403, повторного чтения в Go нет. При приостановке ClickHouse получены 503 для аналитики и 201 для ставки. [В браузере](screens/analytics.png) проверены две компании в одной сессии, HTML и RSC, смена прав, запоздалый ответ, навигация и местный календарь.

Префикс команд ниже и `pnpm arch:check` (179/179): `env -u DATABASE_URL -u REDIS_URL CI=true NX_DAEMON=false NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1 NX_SKIP_NX_CACHE=true TF_RACE_SEED=458 TMPDIR=/tmp/opencode GOTOOLCHAIN=local GOTELEMETRY=off node scripts/evidence.mjs 'Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8'`. Также прошли `pnpm api:check` (40 операций), `pnpm lint`.

На отдельном чистом стенде `TF_STACK=gatean PROXY_PORT=28102 pnpm stack:up analytics` и повторный запуск. С `TF_STACK=gatean`: `pnpm analytics:verify`, `pnpm analytics:rebuild --generation g0002`, `pnpm analytics:switch --generation g0002`, `pnpm analytics:rollback --generation g0001`, `pnpm stack:status`. Итог: `g0001` активно, `g0002` сохранено, отставание на всех 12 партициях обеих групп равно нулю. На этом стенде не было торгов; пересечение импорта со ставкой проверял [отдельный тест](../tests/integration/analytics/recovery.test.cjs). [Восстановление](runbooks/analytics-rebuild.md). Следующий шаг — сравнить поиск с исходной выдачей PostgreSQL.

```text
TF-RUN | sha256:599186d46d3f076d8700ef26d0c3f1b83a2075fe67233fa22bc35c7aaf120cfa | pnpm test:analytics | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8 | pass | AN-01 AN-02 AN-03 AN-04 AN-05 AN-06 AN-07 AN-08 | ["tests/integration/analytics/analytics.test.cjs#golden","tests/integration/analytics/analytics.test.cjs#restart","tests/integration/analytics/analytics.test.cjs#incident","tests/integration/analytics/analytics.test.cjs#conflicts","tests/integration/analytics/analytics.test.cjs#reorder","tests/integration/analytics/http.test.cjs#reports","tests/integration/analytics/http.test.cjs#revoke","tests/integration/analytics/http.test.cjs#outage","tests/integration/analytics/recovery.test.cjs#recover","tests/e2e/analytics.mjs#browser","tests/integration/analytics/http.test.cjs#partial","tests/integration/analytics/http.test.cjs#activity"]
TF-RUN | sha256:599186d46d3f076d8700ef26d0c3f1b83a2075fe67233fa22bc35c7aaf120cfa | pnpm test:go:race | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8 | pass | AN-02 AN-05 | ["tradeflow.local/analytics/internal/ingestion#TestPrefix","tradeflow.local/analytics/internal/httpapi#TestContext"]
```

<a id="r28"></a>

## R28 · 26.12.2026 · 3.2-A, поисковые документы и теневое сравнение

SE-01…05. [Исходный замер](../specs/search/relevance.md) до изменения каталога: `env -u DATABASE_URL -u REDIS_URL CI=true NX_DAEMON=false NX_NO_CLOUD=true node tests/support/isolated-runner.cjs --search-baseline`. На 1 000 размеченных лотов проверены словоформы и обозначения моделей. PostgreSQL обслуживает выдачу, `shadow` сравнивает только ID. Совпали 28 проверок фильтров и времени. После изменения цены с 10 000 000 до 10 500 000 копеек проверка кандидата исключила его по старому потолку. В индексе нет черновика. Проверены TLS, отдельные роли, версия до 9223372036854775807, скрытие при порядке 2 → 3 → 4 → 3, повтор после `SIGKILL` между записью и подтверждением Kafka. Частичный ответ 429 воспроизведён тестом транспорта. В Chromium проверены HTML, RSC, прямая ссылка и возврат назад. Следующий шаг — проверить выдачу OpenSearch с PIT, отказ поиска и перестройку.

Префикс: `env -u DATABASE_URL -u REDIS_URL CI=true NX_DAEMON=false NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1 NX_SKIP_NX_CACHE=true TF_RACE_SEED=457 TMPDIR=/tmp/opencode GOTOOLCHAIN=local GOTELEMETRY=off node scripts/evidence.mjs 'Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, OpenSearch 3.5.0, Chromium'`.

```text
TF-RUN | sha256:f68c60b372ff3d4ecdfab043704223cd9f34ad50683f328dc518bf05fc068f7e | pnpm test:search | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, OpenSearch 3.5.0, Chromium | pass | SE-01 SE-02 SE-03 SE-04 SE-05 | ["tests/integration/search/search.test.cjs#shadow","tests/e2e/search.mjs#catalogBrowser","tests/integration/search/search.test.cjs#replay","apps/search/test/search.test.cjs#SE-04: после частичного отказа повторяется только 429, неожиданный размер ответа останавливает пакет"]
```

<a id="r29"></a>

## R29 · 26.12.2026 · 3.2-B, листание и смена индекса

`env -u TF_STACK -u DATABASE_URL -u REDIS_URL CI=true NX_DAEMON=false NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1 pnpm platform:smoke --profile full`. При первом запуске раннее обращение к истории нового лота получило 404. Для этого запроса добавлено ожидание публикации в пределах 30 с. Повтор с нуля на одноразовом Compose-проекте: лот `542f91fc-0029-4053-aeca-2b5c01708389`, версия 4, уведомление 40 мс, каталог OpenSearch 1 331 мс, история ClickHouse 1 073 мс, сверка и браузер прошли. Удалены только тома одноразового проекта.

SE-01…09. Три страницы одного снимка при ставке, отмене и публикации. Удаление PIT привело к 409, браузер сохранил фильтры при обновлении. В паузе OpenSearch открылась первая страница FTS, прошли ставка и расчёт. При повторе [сравнения](evidence/performance.md#search) на 1 000 лотов и 80 запросах nDCG@10 на контрольной половине — 0,47967 и 0,93333, p95 — 22,34 и 51,71 мс. Чтение из OpenSearch включается явно. Префикс обеих проверок как в [R28](#r28). Прошли также `pnpm lint`, `pnpm format:check`, `pnpm api:check`, `pnpm arch:check` (182 теста).

`TF_STACK=gatese PROXY_PORT=18232 pnpm stack:up search`. Далее с `TF_STACK=gatese`: `pnpm search:engine opensearch`, `pnpm smoke:search`, `pnpm search:bootstrap --generation g0002`, `pnpm search:rebuild --generation g0002`, `pnpm search:verify --generation g0002`, `pnpm search:switch --generation g0002`, `pnpm search:rollback`, `pnpm search:engine postgres`, `pnpm stack:status`, `pnpm stack:up search`, `pnpm stack:down`. Лот `1ac5d241-d45e-4815-9fb4-cef69a3352de`, версия 4, уведомление получено за 10 мс, проверка каталога за 911 мс, браузер и сверка прошли. При [переключении и откате](runbooks/search-reindex.md) обе группы догнали 12 партиций. Тома сохранены. Следующий шаг — развернуть ядро в локальном kind.

```text
TF-RUN | sha256:d44ed17f287c15cc5379720929a4c049a8d62fc103a2159b2096fc6aad874c33 | pnpm test:search | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, OpenSearch 3.5.0, Chromium | pass | SE-01 SE-02 SE-03 SE-04 SE-05 SE-06 SE-07 SE-08 | ["tests/integration/search/search.test.cjs#shadow","tests/e2e/search.mjs#catalogBrowser","tests/integration/search/search.test.cjs#replay","apps/search/test/search.test.cjs#SE-04: после частичного отказа повторяется только 429, неожиданный размер ответа останавливает пакет","tests/integration/search/pages.test.cjs#pages","tests/e2e/search.mjs#continuationBrowser","tests/integration/search/pages.test.cjs#outage","tests/integration/search/pages.test.cjs#generations"]
TF-RUN | sha256:d44ed17f287c15cc5379720929a4c049a8d62fc103a2159b2096fc6aad874c33 | pnpm search:evaluate | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, OpenSearch 3.5.0, Chromium | pass | SE-09 | ["tests/integration/search/evaluate.test.cjs#evaluate"]
```

<a id="r30"></a>

## R30 · 26.12.2026 · Пауза в 4.0-A, ядро в kind

По просьбе пользователя работа остановлена внутри 4.0-A. Полностью пройдены 11 из 15 шагов, последний — [3.2-B](#r29). Результаты прошлых шагов относятся к указанным в них версиям. В этом запуске подтверждены **KUBE-01 и KUBE-07**.

Стенд `gate40`, кластер `tf-6d6b5e198d872f66`, выпуск `tf-6d6b5e198d872f66-d77952cf5367`. Префикс команд стенда: `env PATH=/tmp/opencode/tf-bin:$PATH TF_KIND=gate40`. Инструменты находятся во временном каталоге. Выполнены `pnpm k8s:prepare`, `pnpm k8s:build`, `pnpm k8s:up --profile core --disposable --port 18340`, `pnpm k8s:smoke`, `pnpm k8s:backup` до и после расчёта, `pnpm k8s:status`. Исправлены права группы Redis на чтение конфигурации и расчёт ресурсов при возобновлении: в бюджет запуска входят HPA, снятые при остановке.

Публикация лота `0cbf169e-da04-47b5-892f-529b4c57e82c`, повтор первой ставки с тем же ключом, вторая ставка, уведомление за 10 мс, каталог PostgreSQL за 21 мс, проверка в Chromium и сверка прошли. После расчёта — две ставки, одна сделка, один `SETTLE`. В профиле `core` девять событий ожидают Kafka. После исправления выполнен `pnpm k8s:up --profile core --port 18340`.

При повторе [восстановления](../specs/deployment/rollback.md) после штатной остановки Pod PostgreSQL сменился с `d8532b91-e009-4af0-8343-48f71c73ae76` на `df08239e-d76c-402e-bce0-3614d3523f57`, UID PVC сохранился: `7513056d-5431-4f8b-b3a7-99f7209a15bc`. Копии `face61973c08` и `8094ae549fcb` восстановлены в отдельных пустых БД, сверены с исходными снимками и проверены через `ledger:check`. Контрольные суммы торгов, кошельков, проводок и интеграционных фактов до и после запуска совпали. Итог `pnpm k8s:down` и `pnpm k8s:status`: `paused=true`, рабочих Pod и HPA нет, `backups` и `data-postgres-0` в состоянии `Bound`. Кластер сохранён.

Выполнены `pnpm lint`, `pnpm format:check`, `pnpm exec oxlint --deny-warnings deploy`, `pnpm exec oxfmt --check deploy/scripts/*.mjs deploy/tests/*.mjs deploy/charts/tradeflow/tests/*.mjs`, `node --test tests/architecture/docs.test.mjs` (14/14), `git diff --check`, `pnpm docs:generate`, `pnpm docs:check`. Для обеих команд ниже после префикса стенда использован `node scripts/evidence.mjs 'Docker Desktop, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, PostgreSQL 18, core'`. Проверки манифестов и защиты стенда прошли (10/10).

```text
TF-RUN | sha256:25e13416f798d19ad9d4ede76f32dca1e0f2745c3b2d852455f2950712e254b9 | pnpm k8s:check | linux/x64 Node v26.15.1 Docker Desktop, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, PostgreSQL 18, core | pass | KUBE-01 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles"]
TF-RUN | sha256:25e13416f798d19ad9d4ede76f32dca1e0f2745c3b2d852455f2950712e254b9 | pnpm k8s:test:resume | linux/x64 Node v26.15.1 Docker Desktop, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, PostgreSQL 18, core | pass | KUBE-07 | ["deploy/tests/resume.mjs#resumeWithData"]
```

После разрешения продолжить: `env PATH=/tmp/opencode/tf-bin:$PATH TF_KIND=gate40 pnpm k8s:up --profile core --port 18340`. Первый незакрытый критерий — KUBE-02: связать холодный запуск, торги и повторный выпуск с проверкой сохранности предыдущих результатов плановой сверки. Для KUBE-03…06 и KUBE-08 проверены условия в манифестах. Остаются [сценарии в кластере](../specs/deployment/rollout.md): два контекста и замена API, обновление worker при закрытии, рост и уменьшение числа реплик, сетевая изоляция, сбой и повтор миграции. 4.0-B и 5.0-A/B не начинались.

<a id="r31"></a>

## R31 · 26.12.2026 · 4.0-A · Холодный запуск, обновление и откат

KUBE-01…08. Отдельный одноразовый `core` с наблюдаемостью, Docker Desktop, 16 CPU и 15 585 МиБ. В раунде `a88ff236-9e5c-4400-8733-6563b82088d1` обе вкладки заново подписались после замены API. Во время работы двух worker у каждого из четырёх проверочных запросов два вызова за два интервала. Сохранились две ставки, одна сделка, один `SETTLE` и все шесть предыдущих сверок. При повторном подключении тома UID `299a34d1-5f7b-439c-a797-845769092182` изменился Pod PostgreSQL. Копии восстановлены в отдельные БД и сверены. На испорченной тестовой копии сверка дважды обнаружила два нарушения FIN-02. Ошибка миграции остановила выпуск до переключения. После исправления и отката (ревизии 4, 8, 9) сверка прошла.

За 27 секунд 1 086 чтений web, 4 207 API. Готовые реплики каждого сервиса 1 → 2 → 1, снижение через 86 секунд. Проверены сетевые запреты, доступ Prometheus к API и worker, Grafana и два сервиса трассировки. Отчёты запуска, нагрузки и отката сохранены локально в `artifacts/k8s/tf-ecbcc335be0131e1/`. Тестовый кластер удалён, `gate40` оставлен на паузе.

Обе команды ниже выполнены с префиксом `env PATH=/tmp/opencode/tf-bin:$PATH CI=true NX_DAEMON=false NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1 node scripts/evidence.mjs 'Docker Desktop, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, PostgreSQL 18, Chromium, core + observability'`. Проверка тома из R30 повторена внутри полного сценария. Дополнительно: `pnpm lint`, `pnpm format:check`, `node --test tests/architecture/docs.test.mjs`, `pnpm docs:generate`, `pnpm docs:check`. Дальше — KUBE-09 и KUBE-10.

```text
TF-RUN | sha256:b09502cf09db56e3f1fe9a2a2148311762b156ffec0665529858c9e254088a06 | pnpm k8s:check | linux/x64 Node v26.15.1 Docker Desktop, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, PostgreSQL 18, Chromium, core + observability | pass | KUBE-01 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles"]
TF-RUN | sha256:b09502cf09db56e3f1fe9a2a2148311762b156ffec0665529858c9e254088a06 | pnpm k8s:test:core | linux/x64 Node v26.15.1 Docker Desktop, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, PostgreSQL 18, Chromium, core + observability | pass | KUBE-02 KUBE-03 KUBE-04 KUBE-05 KUBE-06 KUBE-07 KUBE-08 | ["deploy/tests/core.mjs#coldStart","deploy/tests/edge.mjs#originCheck","deploy/tests/edge.mjs#edgeRound","deploy/tests/rolling.mjs#rolling","deploy/tests/discrepancy.mjs#discrepancy","deploy/tests/scale.mjs#scale","deploy/tests/network.mjs#network","deploy/tests/network.mjs#telemetry","deploy/tests/resume.mjs#resumeWithData","deploy/tests/upgrade.mjs#upgrade"]
```

<a id="r32"></a>

## R32 · 27.12.2026 · 4.0-B · GitOps, восстановление профилей и общая приёмка

**27 из 27 команд, 81 из 81 критериев до v4.0.** На локальных изменениях поверх `42162f64d4606ba0814ce2bdffb15c4ab3861984` с 26.12 23:28:50 до 27.12 01:00:57 UTC прошёл один последовательный прогон. Отпечаток `sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233` не менялся. В [матрице](TRACEABILITY.md) сохранены 34 исходных критерия, добавлены BASE-01…08, EV-01…09, NT-01…03, AN-01…08, SE-01…09 и KUBE-01…10. Для 19 команд с критериями сверены 90 сочетаний команды и именованной проверки с фактами этого прогона.

### Воспроизведение

Условия: Linux x64, Node.js 26.15.1, pnpm 12.31.0, Docker Desktop 29.5.3, 16 CPU, 15 585 МиБ, cgroup v2. Подготовка описана в [проверках](TESTING.md) и [руководстве по развёртыванию](../deploy/README.md). Точка входа — `pnpm platform:check --through 4.0`. Точная локальная команда с путём к установленным инструментам, отключённым кешем Nx и блокировкой каталога на время проверки:

```sh
flock -n artifacts env -u DATABASE_URL -u REDIS_URL -u TF_KIND -u TF_STACK \
  PATH=/tmp/opencode/tf-bin:$PATH CI=true NX_DAEMON=false NX_NO_CLOUD=true \
  NEXT_TELEMETRY_DISABLED=1 NX_SKIP_NX_CACHE=true TF_RACE_SEED=457 \
  TMPDIR=/tmp/opencode GOTOOLCHAIN=local GOTELEMETRY=off \
  TF_ENVIRONMENT='Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7' \
  pnpm platform:check --through 4.0 > artifacts/platform-4-accept4.log 2>&1
```

Итоги команд и их границы времени — `artifacts/platform-4.0.json`, факты — `artifacts/evidence/<хеш>.jsonl`. Для просмотра выполните `node scripts/evidence.mjs --report`. В зачёт вошли только завершившиеся команды с тем же окружением и отпечатком. На предыдущей версии `f13537f3…` при параллельной диагностике Oxlint закончилась память во время GitOps. Ещё две попытки пересеклись при повторной сборке `dist`: одна потеряла `persistence.js`, вторую остановили. Их результаты исключены.

### Торги и нагрузка

В BID-03 после шести шагов — восемь операций, 16 строк проводок и одна сделка. RACE-01…06 проверены в 20 сериях на независимых подключениях к PostgreSQL с начальным значением 457. В четырёх профилях k6 нет неожиданных ошибок, ответов 5xx, тайм-аутов, незавершённых и пропущенных итераций. Сверки кошельков и лотов не нашли расхождений.

| Профиль | Объём и исход | Измерения |
| --- | --- | --- |
| `hot` | 100 запросов на один лот, 1 ставка и 99 ожидаемых HTTP 409 | p95 запроса 625,847 мс, ожидания блокировки 127,912 мс, удержания 11,965 мс |
| `various` | За 180 с приняты 3 000 ставок на 100 лотов | p95 запроса 444,322 мс, ожидания блокировки 3,264 мс |
| `closing` | 50 из 50 ставок, 50 продаж, 51 лот без продажи, 50 `SETTLE`, активных удержаний нет | p95 запроса 507,922 мс; `batchP95Ms` 1 415, `singleMs` 475 |
| `catalog` | 10 000 лотов, 8 938 чтений: 3 566 списков, 900 поисков, 4 472 карточки | p95 всех чтений 8,234 мс; по видам 8,819 / 7,279 / 7,643 мс |

### События и проекции

Двадцать повторных вызовов одной команды дали один `BidAccepted`. После остановки процесса сразу за подтверждением Kafka и повторной аренды сохранилась одна сделка. При отказе очереди ошибок позиция не перескочила через событие. Зафиксирован один инцидент, проверен адресный повтор. Два импорта исходного состояния с миграции `0013` сохранили четыре лота, две сделки и резерв. После утраты диапазона потребовался новый экспорт. Две попытки доставки уведомления сохранили одну запись и `readAt`.

В аналитике проверены три ставки и одна сделка. В AN-02 после сбоя и загрузки архива в таблице 18 физических строк; каноническая сделка одна. Проверены карантин, повтор, сверка двух групп потребителей, переключение и откат. При недоступном ClickHouse отчёт вернул HTTP 503, ставка — HTTP 201.

Для SE-01 выполнено 28 сравнений с SQL. В SE-09 корпус `sha256:a3c6ca9daa667b679e03c06d34f3fd21b8646fd6cb2891eba6922f2efcfba0c6` содержит 1 000 лотов, 40 обучающих и 40 контрольных запросов. На контрольной части PostgreSQL / OpenSearch: nDCG@10 — 0,47967 / 0,93333; MRR — 0,5 / 0,93333; p95 — 16,501 / 52,179 мс; ложных срабатываний — 0 / 0. При остановке OpenSearch сработал полнотекстовый поиск PostgreSQL. По умолчанию сохранён `CATALOG_ENGINE=postgres`.

### Развёртывание и восстановление

В `core` при перекрытии двух worker каждый из четырёх запросов сверки выполнился дважды за два интервала. Остались одна сделка, один `SETTLE` и шесть предыдущих сверок. За 36 с выполнено 1 780 чтений web и 6 231 API. У обоих сервисов HPA изменил число готовых реплик 1 → 2 → 1, снижение через 87 с. Проверены блокировка выпуска при ошибке миграции, исправление и откат (ревизии 4, 8 и 9). Финансовая сверка прошла.

В KUBE-09 Argo CD синхронизировал выпуск по четырём коммитам отдельного локального репозитория стенда. Проверены повторная синхронизация, обнаружение `OutOfSync`, возврат к `Synced`, пауза, возобновление и `git revert`. После отката сохранилась одна операция `SETTLE`, сверка прошла.

В KUBE-10 проверены `events`, `analytics`, `search`, `full` и повторный запуск `full` с наблюдаемостью. В каждом профиле после одного повтора доставки осталась одна запись уведомления, `readAt` сохранился. В одном раунде `full` задержки уведомления, каталога и истории составили 10, 1 573 и 1 245 мс соответственно. Это отдельные наблюдения. После остановки и запуска сохранены четыре тома PostgreSQL, Kafka, ClickHouse и OpenSearch, идентификатор KRaft и 42 позиции Kafka. Redis пересоздан. На контрольном срезе отставание — 0 записей; для пустого раздела уведомлений допускается отсутствие подтверждения. Совпали две ставки, одна сделка, один лот, три отчёта и один документ без видимости в каталоге. Сохранился один `SETTLE`, расхождений в проводках нет.

### Сопровождение и границы результата

Обновлены зависимости JS/TS и Go, настройки Renovate, Oxfmt и Oxlint. Два запуска `pnpm format` подряд дали одинаковое содержимое. Проверены 130 ручных ссылок на строки кода, у 111 обновлены адреса. [Правила оформления](CODE_STYLE.md) распространяются на SQL в файлах и литералах. Разовая сверка с исходниками подтвердила одинаковые токены у 357 фрагментов PostgreSQL, включая 14 тел `$$…$$`, и одинаковые деревья разбора 322 полных запросов с учётом смещения позиций. Совпали 55 канонических выражений ClickHouse. Для двух ранее выпущенных миграций проверены прежние контрольные суммы и отказ при посторонней правке. В проект не добавлялся форматтер SQL.

Испытания выполнены на одной локальной машине. Перенос результатов на распределённый кластер и предел пропускной способности не проверялись. Результат внешнего CI учитывается отдельно. После приёмки удалены 14 томов и 187 тегов собственных тестовых сборок, сохранены пользовательские окружения и приостановленный `gate40`. Для отката приложения используйте [порядок для владельца выпуска](../deploy/README.md); данные и миграции требуют отдельной проверки совместимости. Граница приёмки — v4.0. Следующий этап по плану, v5.0, не запускался.

```text
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm arch:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | BASE-01 BASE-06 BASE-07 BASE-08 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm test | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | LOT-03 BASE-03 | ["libs/backend/auction/test/trading.test.cjs#LOT-03: 31, 30, 8 секунд и жёсткая граница","apps/web/test/session-focus.test.mjs#BASE-03: неизвестный 403 скрывает данные до проверки и отменяет запоздалый ответ","apps/web/test/session-access.test.mjs#BASE-03: отказ операции не сбрасывает другую компанию и не перезагружает вкладку"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm test:integration | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | FIN-01 FIN-02 FIN-03 FIN-04 FIN-05 FIN-06 AUTH-01 AUTH-02 AUTH-03 AUTH-04 LOT-01 LOT-02 BID-01 BID-02 BID-03 IDEM-01 IDEM-02 RACE-01 RACE-02 RACE-03 RACE-04 RACE-05 RACE-06 FAIL-01 FAIL-02 FAIL-03 FAIL-04 REP-01 BASE-05 BASE-08 EV-01 EV-02 NT-01 NT-03 | ["tests/integration/ledger/reconciliation.test.cjs#main","tests/integration/ledger/posting.test.cjs#checkPosting","tests/integration/auctions/golden.test.cjs#main","tests/integration/failures/transaction-rollback.test.cjs#rollback","tests/integration/contracts/http.test.cjs#run","tests/integration/identity/invitations.test.cjs#checkInvitations","tests/integration/identity/access.test.cjs#checkAccess","tests/integration/auctions/races.test.cjs#boundaries","tests/integration/auctions/races.test.cjs#wallets","tests/integration/auctions/races.test.cjs#cross","tests/integration/auctions/races.test.cjs#waitPastDeadline","tests/integration/auctions/races.test.cjs#closing","tests/integration/auctions/races.test.cjs#cancel","tests/integration/failures/restart-worker.test.cjs#restartWorker","tests/integration/failures/publisher-crash.test.cjs#recover","tests/integration/failures/publisher-crash.test.cjs#outage","tests/integration/reporting/reports.test.cjs#reports","tests/integration/ledger/schedule.test.cjs#verifySchedule","tests/integration/events/recipients.test.cjs#recipients"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm demo:proof | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | BASE-08 | ["tests/demo/demo-proof.cjs#main"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm test:smoke | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | FIN-01 OPS-01 BASE-08 | ["tests/integration/database/role.test.cjs#verify","scripts/restore.mjs#verifyRestore"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm test:e2e | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | AUTH-01 AUTH-02 AUTH-04 IDEM-01 LIVE-01 LIVE-02 LIVE-03 UI-01 BASE-02 BASE-03 BASE-04 | ["tests/e2e/session-context.mjs#verifyReportAccess","tests/e2e/session-context.mjs#revokeOnFocus","tests/e2e/session-context.mjs#verifySessionContext","tests/e2e/auction-round.mjs#exercise","tests/e2e/auction-round.mjs#fits"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm test:load | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | BASE-08 | ["scripts/load.mjs#verifyBaseline"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm events:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-07 | ["tests/contracts/events/events.test.mjs#EV-07: канонические суммы, версии, закрытый документ и совместимый читатель"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm test:go:contracts | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-07 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm test:go:race | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-07 AN-02 AN-05 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility","tradeflow.local/analytics/internal/ingestion#TestPrefix","tradeflow.local/analytics/internal/httpapi#TestContext"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm test:events | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-03 EV-04 EV-05 EV-06 EV-08 EV-09 | ["tests/integration/events/events.test.cjs#brokerOutage","tests/integration/events/events.test.cjs#ackCrash","tests/integration/events/events.test.cjs#ordering","tests/integration/events/recovery.cjs#quarantine","tests/integration/events/archive.test.cjs#upgrade","tests/integration/events/recovery.cjs#lostRange"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm test:notifications | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | NT-01 NT-02 NT-03 | ["tests/integration/notifications/notifications.test.cjs#crash","tests/integration/notifications/notifications.test.cjs#recover","tests/integration/notifications/notifications.test.cjs#rollback"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm test:analytics | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | AN-01 AN-02 AN-03 AN-04 AN-05 AN-06 AN-07 AN-08 | ["tests/integration/analytics/analytics.test.cjs#golden","tests/integration/analytics/analytics.test.cjs#restart","tests/integration/analytics/analytics.test.cjs#incident","tests/integration/analytics/analytics.test.cjs#conflicts","tests/integration/analytics/analytics.test.cjs#reorder","tests/integration/analytics/http.test.cjs#reports","tests/integration/analytics/http.test.cjs#revoke","tests/integration/analytics/http.test.cjs#outage","tests/integration/analytics/recovery.test.cjs#recover","tests/e2e/analytics.mjs#browser","tests/integration/analytics/http.test.cjs#partial","tests/integration/analytics/http.test.cjs#activity"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm test:search | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | SE-01 SE-02 SE-03 SE-04 SE-05 SE-06 SE-07 SE-08 | ["tests/integration/search/search.test.cjs#shadow","tests/e2e/search.mjs#catalogBrowser","tests/integration/search/search.test.cjs#replay","apps/search/test/search.test.cjs#SE-04: после частичного отказа повторяется только 429, неожиданный размер ответа останавливает пакет","tests/integration/search/pages.test.cjs#pages","tests/e2e/search.mjs#continuationBrowser","tests/integration/search/pages.test.cjs#outage","tests/integration/search/pages.test.cjs#generations"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm search:evaluate | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | SE-09 | ["tests/integration/search/evaluate.test.cjs#evaluate"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm k8s:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-01 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm k8s:test:core | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-02 KUBE-03 KUBE-04 KUBE-05 KUBE-06 KUBE-07 KUBE-08 | ["deploy/tests/core.mjs#coldStart","deploy/tests/edge.mjs#originCheck","deploy/tests/edge.mjs#edgeRound","deploy/tests/rolling.mjs#rolling","deploy/tests/discrepancy.mjs#discrepancy","deploy/tests/scale.mjs#scale","deploy/tests/network.mjs#network","deploy/tests/network.mjs#telemetry","deploy/tests/resume.mjs#resumeWithData","deploy/tests/upgrade.mjs#upgrade"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm k8s:test:gitops | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-09 | ["deploy/tests/gitops.mjs#gitopsRound"]
TF-RUN | sha256:49a25f9dafac71db611c70d01064cc28361555789b908bfa85d862dcd381c233 | pnpm k8s:test:profiles | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-10 | ["deploy/tests/profiles.mjs#profileRounds"]
```

<a id="r33"></a>

## R33 · 27.12.2026 · 4.0-B · Восстановление поиска после отмены запроса

**Пройдены 27 команд и все 81 критерия до v4.0** за 1 ч 29 мин 46 с (02:12:55–03:42:41 UTC). В [матрице](TRACEABILITY.md) подтверждены 34 исходных критерия и 47 новых: BASE-01…08, EV-01…09, NT-01…03, AN-01…08, SE-01…09 и KUBE-01…10. Сверены 19 записей с критериями и 90 сочетаний команды и именованной проверки. Все результаты этой записи получены на `sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598`, локальные изменения поверх `42162f64d4606ba0814ce2bdffb15c4ab3861984`.

### Почему потребовался новый прогон

При проверке промежуточной версии `pnpm test:search` выявил в [сценарии SE-07](../tests/integration/search/pages.test.cjs) два независимых сбоя. Событие подготовки лота с временем на четыре минуты в прошлом могло остаться в очереди. Тогда проверка свежести возвращала `SEARCH_STALE` до запроса к остановленному OpenSearch. Теперь `outage` дожидается публикации и обработки контрольного среза, проверяет исходный источник и курсор и только затем ставит OpenSearch на паузу. Ожидаемый код остаётся `SEARCH_UNAVAILABLE`.

После устранения этой гонки индекс догонял очередь, но процесс чтения завершался с кодом 1. В [клиенте поиска](../apps/search/src/infrastructure/opensearch/client.ts) обработчик отмены возвращал в `EventTarget` сам отклонённый запрос. Ошибка `RequestAbortedError` повторно попадала в процесс как необработанная. Теперь обработчик вызывает `abort()` без возврата результата, а запрос ожидает вызывающий код.

До исправления `node --test apps/search/test/search.test.cjs` прошёл 5 из 6 тестов. После `pnpm --filter @tradeflow/search build` прошли все 6, включая [«Отмена запроса OpenSearch передаёт ошибку только вызывающему коду»](../apps/search/test/search.test.cjs). Отдельно `node tests/support/isolated-runner.cjs --search-pages` и затем общая приёмка подтвердили: новая выдача переходит на PostgreSQL, прежний курсор OpenSearch требует перезапуска выдачи, ставка и продажа проходят, курсор PostgreSQL сохраняет источник. После снятия паузы тот же процесс снова выдаёт результаты из OpenSearch.

### Воспроизведение

Linux x64, Node.js 26.15.1, pnpm 12.31.0, Docker Desktop 29.5.3, 16 CPU, 15 585 МиБ, cgroup v2. [Подготовка инструментов](../deploy/README.md) и [перечень проверок](TESTING.md). Из корня проекта:

```sh
flock -n artifacts env -u DATABASE_URL -u REDIS_URL -u TF_KIND -u TF_STACK \
  PATH=/tmp/opencode/tf-bin:$PATH CI=true NX_DAEMON=false NX_NO_CLOUD=true \
  NEXT_TELEMETRY_DISABLED=1 NX_SKIP_NX_CACHE=true TF_RACE_SEED=457 \
  TMPDIR=/tmp/opencode GOTOOLCHAIN=local GOTELEMETRY=off \
  TF_ENVIRONMENT='Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7' \
  pnpm platform:check --through 4.0 > artifacts/platform-4-accept5.log 2>&1
```

Порядок, интервалы и коды завершения в `artifacts/platform-4.0.json` совпали с записями `artifacts/evidence/<хеш>.jsonl`. Для просмотра результатов текущей версии используйте `node scripts/evidence.mjs --report`. Показатели ниже относятся к этому прогону.

### Торги и нагрузка

В BID-03 за шесть шагов получены восемь операций, 16 строк проводок, одна сделка. В RACE-01…06 выполнено 20 серий с независимыми подключениями, `TF_RACE_SEED=457`. Во всех четырёх профилях k6 нулевые счётчики неожиданных ошибок, ответов 5xx, тайм-аутов, пропущенных и незавершённых итераций. Сверка кошельков и лотов прошла без расхождений.

| Профиль | Объём и исход | Задержки, мс |
| --- | --- | --- |
| `hot` | 100 конкурентных запросов к одному лоту: одна ставка и 99 ожидаемых HTTP 409 | p95 запроса 576,581, ожидания блокировки 107,680, удержания 8,868 |
| `various` | За 180 с приняты 3 000 ставок на 100 лотов | p95 запроса 318,535, ожидания блокировки 2,512 |
| `closing` | 50 из 50 ставок, 50 продаж, 51 лот без продажи, 50 `SETTLE`, активных удержаний нет | p95 запроса 494,382; `batchP95Ms` 1 624, `singleMs` 191 |
| `catalog` | 10 000 лотов, 8 931 чтение: 3 562 списка, 900 поисков, 4 469 карточек | p95 всех чтений 7,573; по видам 7,923 / 6,135 / 7,466 |

### Повторы и восстановление

Двадцать копий одной команды дали один `BidAccepted`. После остановки процесса за подтверждением Kafka и двух аренд осталась одна сделка. При отказе очереди ошибок позиция сохранена, один инцидент разобран адресным повтором. Два импорта с `0013` сохранили четыре лота, две сделки и резерв. Потеря диапазона потребовала нового экспорта. Две попытки доставки уведомления сохранили `readAt`. В AN-02 после сбоя и архива было 18 физических строк и одна каноническая сделка. В AN-06 сверены две работающие группы, три ставки и одна сделка, проверены переключение и откат. При остановке ClickHouse отчёт вернул HTTP 503, ставка — HTTP 201.

В SE-01 выполнено 28 сравнений с SQL. В SE-09 использован корпус `sha256:a3c6ca9daa667b679e03c06d34f3fd21b8646fd6cb2891eba6922f2efcfba0c6`: 1 000 лотов, 40 обучающих и 40 контрольных запросов. На контрольной части PostgreSQL / OpenSearch: nDCG@10 — 0,47967 / 0,93333, MRR — 0,5 / 0,93333, p95 — 16,222 / 48,530 мс, ложных срабатываний — 0 / 0. По умолчанию каталог использует PostgreSQL.

В `core` два worker за два интервала выполнили каждый из четырёх запросов сверки по два раза. Сохранились шесть предыдущих сверок, одна сделка и один `SETTLE`. За 36 с выполнено 1 786 чтений web и 6 297 API. HPA изменил число готовых реплик обоих сервисов 1 → 2 → 1, снижение через 86 с. Проверены отказ миграции, исправление и откат с ревизиями 4, 8 и 9. В KUBE-09 четыре коммита в локальном репозитории стенда проверили синхронизацию Argo CD, `OutOfSync` → `Synced`, паузу, возобновление и `git revert`. После отката один `SETTLE`, сверка успешна.

В `events`, `analytics`, `search` и `full` после одного повтора доставки осталась одна запись уведомления с сохранённым `readAt`. В одном раунде `full` задержки уведомления, каталога и истории составили соответственно 16, 1 472 и 790 мс. После повторного запуска `full` с наблюдаемостью сохранились четыре тома PostgreSQL, Kafka, ClickHouse и OpenSearch, идентификатор KRaft и 42 позиции Kafka. Redis пересоздан. В [контрольном срезе](../deploy/tests/profiles.mjs) отставание составило 0 записей; для пустого раздела уведомлений допускается отсутствие подтверждения. Сверены две ставки, одна сделка, один лот, три отчёта, один документ без видимости в каталоге и один `SETTLE`. Расхождений в проводках нет.

Измерения характеризуют локальный стенд. Доступность внешнего CI, работа в промышленном кластере и поведение при потере узлов этим прогоном не подтверждены. Граница работы — v4.0. Следующий этап дорожной карты требует отдельного решения; 18 критериев v5 не запускались.

```text
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm arch:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | BASE-01 BASE-06 BASE-07 BASE-08 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm test | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | LOT-03 BASE-03 | ["libs/backend/auction/test/trading.test.cjs#LOT-03: 31, 30, 8 секунд и жёсткая граница","apps/web/test/session-focus.test.mjs#BASE-03: неизвестный 403 скрывает данные до проверки и отменяет запоздалый ответ","apps/web/test/session-access.test.mjs#BASE-03: отказ операции не сбрасывает другую компанию и не перезагружает вкладку"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm test:integration | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | FIN-01 FIN-02 FIN-03 FIN-04 FIN-05 FIN-06 AUTH-01 AUTH-02 AUTH-03 AUTH-04 LOT-01 LOT-02 BID-01 BID-02 BID-03 IDEM-01 IDEM-02 RACE-01 RACE-02 RACE-03 RACE-04 RACE-05 RACE-06 FAIL-01 FAIL-02 FAIL-03 FAIL-04 REP-01 BASE-05 BASE-08 EV-01 EV-02 NT-01 NT-03 | ["tests/integration/ledger/reconciliation.test.cjs#main","tests/integration/ledger/posting.test.cjs#checkPosting","tests/integration/auctions/golden.test.cjs#main","tests/integration/failures/transaction-rollback.test.cjs#rollback","tests/integration/contracts/http.test.cjs#run","tests/integration/identity/invitations.test.cjs#checkInvitations","tests/integration/identity/access.test.cjs#checkAccess","tests/integration/auctions/races.test.cjs#boundaries","tests/integration/auctions/races.test.cjs#wallets","tests/integration/auctions/races.test.cjs#cross","tests/integration/auctions/races.test.cjs#waitPastDeadline","tests/integration/auctions/races.test.cjs#closing","tests/integration/auctions/races.test.cjs#cancel","tests/integration/failures/restart-worker.test.cjs#restartWorker","tests/integration/failures/publisher-crash.test.cjs#recover","tests/integration/failures/publisher-crash.test.cjs#outage","tests/integration/reporting/reports.test.cjs#reports","tests/integration/ledger/schedule.test.cjs#verifySchedule","tests/integration/events/recipients.test.cjs#recipients"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm demo:proof | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | BASE-08 | ["tests/demo/demo-proof.cjs#main"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm test:smoke | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | FIN-01 OPS-01 BASE-08 | ["tests/integration/database/role.test.cjs#verify","scripts/restore.mjs#verifyRestore"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm test:e2e | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | AUTH-01 AUTH-02 AUTH-04 IDEM-01 LIVE-01 LIVE-02 LIVE-03 UI-01 BASE-02 BASE-03 BASE-04 | ["tests/e2e/session-context.mjs#verifyReportAccess","tests/e2e/session-context.mjs#revokeOnFocus","tests/e2e/session-context.mjs#verifySessionContext","tests/e2e/auction-round.mjs#exercise","tests/e2e/auction-round.mjs#fits"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm test:load | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | BASE-08 | ["scripts/load.mjs#verifyBaseline"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm events:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-07 | ["tests/contracts/events/events.test.mjs#EV-07: канонические суммы, версии, закрытый документ и совместимый читатель"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm test:go:contracts | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-07 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm test:go:race | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-07 AN-02 AN-05 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility","tradeflow.local/analytics/internal/ingestion#TestPrefix","tradeflow.local/analytics/internal/httpapi#TestContext"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm test:events | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-03 EV-04 EV-05 EV-06 EV-08 EV-09 | ["tests/integration/events/events.test.cjs#brokerOutage","tests/integration/events/events.test.cjs#ackCrash","tests/integration/events/events.test.cjs#ordering","tests/integration/events/recovery.cjs#quarantine","tests/integration/events/archive.test.cjs#upgrade","tests/integration/events/recovery.cjs#lostRange"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm test:notifications | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | NT-01 NT-02 NT-03 | ["tests/integration/notifications/notifications.test.cjs#crash","tests/integration/notifications/notifications.test.cjs#recover","tests/integration/notifications/notifications.test.cjs#rollback"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm test:analytics | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | AN-01 AN-02 AN-03 AN-04 AN-05 AN-06 AN-07 AN-08 | ["tests/integration/analytics/analytics.test.cjs#golden","tests/integration/analytics/analytics.test.cjs#restart","tests/integration/analytics/analytics.test.cjs#incident","tests/integration/analytics/analytics.test.cjs#conflicts","tests/integration/analytics/analytics.test.cjs#reorder","tests/integration/analytics/http.test.cjs#reports","tests/integration/analytics/http.test.cjs#revoke","tests/integration/analytics/http.test.cjs#outage","tests/integration/analytics/recovery.test.cjs#recover","tests/e2e/analytics.mjs#browser","tests/integration/analytics/http.test.cjs#partial","tests/integration/analytics/http.test.cjs#activity"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm test:search | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | SE-01 SE-02 SE-03 SE-04 SE-05 SE-06 SE-07 SE-08 | ["tests/integration/search/search.test.cjs#shadow","tests/e2e/search.mjs#catalogBrowser","tests/integration/search/search.test.cjs#replay","apps/search/test/search.test.cjs#SE-04: после частичного отказа повторяется только 429, неожиданный размер ответа останавливает пакет","tests/integration/search/pages.test.cjs#pages","tests/e2e/search.mjs#continuationBrowser","tests/integration/search/pages.test.cjs#outage","tests/integration/search/pages.test.cjs#generations"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm search:evaluate | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | SE-09 | ["tests/integration/search/evaluate.test.cjs#evaluate"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm k8s:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-01 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm k8s:test:core | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-02 KUBE-03 KUBE-04 KUBE-05 KUBE-06 KUBE-07 KUBE-08 | ["deploy/tests/core.mjs#coldStart","deploy/tests/edge.mjs#originCheck","deploy/tests/edge.mjs#edgeRound","deploy/tests/rolling.mjs#rolling","deploy/tests/discrepancy.mjs#discrepancy","deploy/tests/scale.mjs#scale","deploy/tests/network.mjs#network","deploy/tests/network.mjs#telemetry","deploy/tests/resume.mjs#resumeWithData","deploy/tests/upgrade.mjs#upgrade"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm k8s:test:gitops | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-09 | ["deploy/tests/gitops.mjs#gitopsRound"]
TF-RUN | sha256:f737295f9d9012c6bc69a0e1753f12fda7d1fa119b103e787dacb5693386c598 | pnpm k8s:test:profiles | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-10 | ["deploy/tests/profiles.mjs#profileRounds"]
```

<a id="r34"></a>

## R34 · 27.12.2026 · Публичные входы модулей и упаковка

**27 из 27 команд, 81 из 81 критерия до v4.0** на `sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49` поверх `04579e1080c94b8ecba4d9f5283507641909acc6`. Прогон 10:36:25–12:15:59 UTC. Сверены 19 записей с ID и 90 именованных проверок. Время и результаты относятся к локальному окружению, внешний CI не подтверждён.

Добавлены 65 файлов публичных экспортов. Для 1 201 импорта, включая 426 изменённых путей, сверены исходные определения и вид импорта. Сохранились 31 вход пакетов, 216 экспортов в декларациях и 130 исполняемых экспортов. Обновлены правила архитектуры, примеры импортов и ссылки. Первая приёмка `16cf9d44…` обнаружила вложенный `kafka/cli.js` в образах сервисов. Исправлены отбор файлов в сборке и загрузка зависимостей чтения поиска. Повторный `pnpm test:smoke` и общая приёмка прошли.

```sh
CI=true NX_DAEMON=false NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1 NX_SKIP_NX_CACHE=true TF_RACE_SEED=457 GOTOOLCHAIN=local GOTELEMETRY=off TF_ENVIRONMENT='Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7' pnpm platform:check --through 4.0
pnpm docs:generate
sha256sum docs/TRACEABILITY.md
pnpm docs:generate
sha256sum docs/TRACEABILITY.md
pnpm docs:check
git diff --check
```

Следующий шаг — подтвердить расширенные сценарии v4.1 на отдельных стендах. Эти результаты их не покрывают.

```text
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm arch:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | BASE-01 BASE-06 BASE-07 BASE-08 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm test | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | LOT-03 BASE-03 | ["libs/backend/auction/test/trading.test.cjs#LOT-03: 31, 30, 8 секунд и жёсткая граница","apps/web/test/session-focus.test.mjs#BASE-03: неизвестный 403 скрывает данные до проверки и отменяет запоздалый ответ","apps/web/test/session-access.test.mjs#BASE-03: отказ операции не сбрасывает другую компанию и не перезагружает вкладку"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm test:integration | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | FIN-01 FIN-02 FIN-03 FIN-04 FIN-05 FIN-06 AUTH-01 AUTH-02 AUTH-03 AUTH-04 LOT-01 LOT-02 BID-01 BID-02 BID-03 IDEM-01 IDEM-02 RACE-01 RACE-02 RACE-03 RACE-04 RACE-05 RACE-06 FAIL-01 FAIL-02 FAIL-03 FAIL-04 REP-01 BASE-05 BASE-08 EV-01 EV-02 NT-01 NT-03 | ["tests/integration/ledger/reconciliation.test.cjs#main","tests/integration/ledger/posting.test.cjs#checkPosting","tests/integration/auctions/golden.test.cjs#main","tests/integration/failures/transaction-rollback.test.cjs#rollback","tests/integration/contracts/http.test.cjs#run","tests/integration/identity/invitations.test.cjs#checkInvitations","tests/integration/identity/access.test.cjs#checkAccess","tests/integration/auctions/races.test.cjs#boundaries","tests/integration/auctions/races.test.cjs#wallets","tests/integration/auctions/races.test.cjs#cross","tests/integration/auctions/races.test.cjs#waitPastDeadline","tests/integration/auctions/races.test.cjs#closing","tests/integration/auctions/races.test.cjs#cancel","tests/integration/failures/restart-worker.test.cjs#restartWorker","tests/integration/failures/publisher-crash.test.cjs#recover","tests/integration/failures/publisher-crash.test.cjs#outage","tests/integration/reporting/reports.test.cjs#reports","tests/integration/ledger/schedule.test.cjs#verifySchedule","tests/integration/events/recipients.test.cjs#recipients"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm demo:proof | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | BASE-08 | ["tests/demo/demo-proof.cjs#main"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm test:smoke | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | FIN-01 OPS-01 BASE-08 | ["tests/integration/database/role.test.cjs#verify","scripts/restore.mjs#verifyRestore"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm test:e2e | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | AUTH-01 AUTH-02 AUTH-04 IDEM-01 LIVE-01 LIVE-02 LIVE-03 UI-01 BASE-02 BASE-03 BASE-04 | ["tests/e2e/session-context.mjs#verifyReportAccess","tests/e2e/session-context.mjs#revokeOnFocus","tests/e2e/session-context.mjs#verifySessionContext","tests/e2e/auction-round.mjs#exercise","tests/e2e/auction-round.mjs#fits"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm test:load | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | BASE-08 | ["scripts/load.mjs#verifyBaseline"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm events:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-07 | ["tests/contracts/events/events.test.mjs#EV-07: канонические суммы, версии, закрытый документ и совместимый читатель"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm test:go:contracts | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-07 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm test:go:race | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-07 AN-02 AN-05 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility","tradeflow.local/analytics/internal/ingestion#TestPrefix","tradeflow.local/analytics/internal/httpapi#TestContext"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm test:events | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-03 EV-04 EV-05 EV-06 EV-08 EV-09 | ["tests/integration/events/events.test.cjs#brokerOutage","tests/integration/events/events.test.cjs#ackCrash","tests/integration/events/events.test.cjs#ordering","tests/integration/events/recovery.cjs#quarantine","tests/integration/events/archive.test.cjs#upgrade","tests/integration/events/recovery.cjs#lostRange"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm test:notifications | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | NT-01 NT-02 NT-03 | ["tests/integration/notifications/notifications.test.cjs#crash","tests/integration/notifications/notifications.test.cjs#recover","tests/integration/notifications/notifications.test.cjs#rollback"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm test:analytics | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | AN-01 AN-02 AN-03 AN-04 AN-05 AN-06 AN-07 AN-08 | ["tests/integration/analytics/analytics.test.cjs#golden","tests/integration/analytics/analytics.test.cjs#restart","tests/integration/analytics/analytics.test.cjs#incident","tests/integration/analytics/analytics.test.cjs#conflicts","tests/integration/analytics/analytics.test.cjs#reorder","tests/integration/analytics/http.test.cjs#reports","tests/integration/analytics/http.test.cjs#revoke","tests/integration/analytics/http.test.cjs#outage","tests/integration/analytics/recovery.test.cjs#recover","tests/e2e/analytics.mjs#browser","tests/integration/analytics/http.test.cjs#partial","tests/integration/analytics/http.test.cjs#activity"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm test:search | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | SE-01 SE-02 SE-03 SE-04 SE-05 SE-06 SE-07 SE-08 | ["tests/integration/search/search.test.cjs#shadow","tests/e2e/search.mjs#catalogBrowser","tests/integration/search/search.test.cjs#replay","apps/search/test/search.test.cjs#SE-04: после частичного отказа повторяется только 429, неожиданный размер ответа останавливает пакет","tests/integration/search/pages.test.cjs#pages","tests/e2e/search.mjs#continuationBrowser","tests/integration/search/pages.test.cjs#outage","tests/integration/search/pages.test.cjs#generations"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm search:evaluate | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | SE-09 | ["tests/integration/search/evaluate.test.cjs#evaluate"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm k8s:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-01 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm k8s:test:core | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-02 KUBE-03 KUBE-04 KUBE-05 KUBE-06 KUBE-07 KUBE-08 | ["deploy/tests/core.mjs#coldStart","deploy/tests/edge.mjs#originCheck","deploy/tests/edge.mjs#edgeRound","deploy/tests/rolling.mjs#rolling","deploy/tests/discrepancy.mjs#discrepancy","deploy/tests/scale.mjs#scale","deploy/tests/network.mjs#network","deploy/tests/network.mjs#telemetry","deploy/tests/resume.mjs#resumeWithData","deploy/tests/upgrade.mjs#upgrade"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm k8s:test:gitops | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-09 | ["deploy/tests/gitops.mjs#gitopsRound"]
TF-RUN | sha256:97e8f60ad91c1f5ad8040379f8ad7003ceebfd3f8511d8bea0f18ac78ddb9d49 | pnpm k8s:test:profiles | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-10 | ["deploy/tests/profiles.mjs#profileRounds"]
```

<a id="r35"></a>
## R35 · 27.12.2026 · v4.1–v4.2 · Отчёты, переключение проекций и выпуск

**29 самостоятельных команд прошли, подтверждены 81 из 81 критериев** на `sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0` поверх `04579e1080c94b8ecba4d9f5283507641909acc6`. Время: 16:13:28–19:37:13 UTC, с перерывом. Сверены 30 результатов, 19 успешных записей с ID и 108 разных пар «команда и именованная проверка». [Матрица](TRACEABILITY.md) учитывает последний результат каждой проверки этой версии. R33 и R34 относятся к другим версиям.

**Сбой и продолжение.** В первом запуске `platform:check` прошли 26 из 27 шагов. На шаге `k8s:test:profiles` в профиле `search` Docker не подтвердил остановку узла kind. Ошибка очистки скрыла первичную причину; установить её по оставшимся данным не удалось. Исходная сводка с кодом 1 сохранена. После перезапуска WSL и Docker для одноразового стенда восстановили kubeconfig, сверили его исходный SHA-256, контейнер и UID пространств имён. `pnpm k8s:down --disposable` удалил этот стенд и его том. На том же отпечатке отдельно выполнили `test:race`, `test:observability` и повторный `k8s:test:profiles`. Первые 26 шагов не повторяли. Ошибка KUBE-10 и результат второй попытки приведены ниже в порядке выполнения.

### Что проверено

- **A1, A2 · AN-03, AN-04.** Из двух продаж по 110 000 ₽ только у первой был полный набор фактов. Прежний расчёт давал 200%, API отвечал 503. Конфликт при нулевом отставании ошибочно давал `caught_up`. В `integrity` до завершения доставки оборот 220 000 ₽ виден, доля побед скрыта, после доставки доля равна 100%. В трёх сессиях проверены 2/3, 1/3 и отсутствие участия. `TestReportMeasurementScope` отклоняет измерения из будущего, старше 15 секунд и для другого поколения. [Проверка целостности](../specs/analytics/recovery.md) рассчитана на добавление фактов в отдельную базу каждого поколения.
- **A3 · AN-06.** Сопоставление одних итогов пропускало перенос сделки на 1 мс через полночь UTC. `dimensions` блокирует такое переключение и подмены категории и продления. В `closingAtBoundary` при правильных ID исходная сверка пропустила подмену выигравшей ставки. Теперь переход блокируют также неверная цена, продавец и число ставок. Точность ограничена миллисекундами и корректностью исходных данных PostgreSQL.
- **S1, S2 · EV-09, AN-06, SE-08.** В модели прежнего переключения при потере ответа после смены alias получали B/A/A, после `COMMIT` — A/B/A (alias, PostgreSQL, локальный файл). `recoverSwitch` на живом стенде возобновляет операцию по сохранённому ID, при чужом или неоднозначном alias останавливается. Раньше новая публикация между проверками приводила к `PROJECTION_BEHIND` даже после доставки. `liveSwitch` и `liveAnalytics` сверяют [фиксированную границу](decisions/0012-projection-switch.md#live) при продолжающихся торгах. В поиске за время перехода и возврата добавилось 11 событий. `lostRange` и `lostSwitchRange` проверяют недоступный диапазон Kafka и запрет активации. Прежняя строгая сверка сохранена.
- **S3, S4 · SE-06.** В модели 32 вкладок число открытий PIT до изменения росло 32 → 64 → 96 → 128. В `snapshotBudget` на реальном OpenSearch после волн на 15-й, 30-й и 45-й секундах осталось 32 PIT, выполнено 96 пакетных запросов за видимыми карточками. При 128 открытых PIT следующий запрос обслужил PostgreSQL, после истечения срока осталось 0. Проверены одновременный возврат фокуса и сети и отзыв доступа. Пустой запрос с `relevance` раньше сбрасывал каждый следующий курсор. В `emptyNavigation` после однократной нормализации SSR и браузер показывают одни и те же 75 разных лотов на трёх страницах. Назад и вперёд возвращают те же ID.
- **S5 · SE-09.** При перестановке UUID товар уступал креплению с тем же баллом. После настройки на обучающей части `evaluate` подтверждает в OpenSearch первое место товара по 10 из 10 контрольных кодов на всех пяти наборах, без равенства баллов в этих парах. [Корпуса, неудачные варианты, качество и задержка](evidence/performance.md#search).
- **K1, K2 · KUBE-08…10.** До отката проверяются конфигурации образов из переданных архивов, миграции, проводки и проекции целевого выпуска. `projectionRollback` при отставании или неверном хеше с нулевым отставанием требует отказа без смены ревизии. После обрыва между применением и сохранением результата повтор подтверждает ровно одну новую ревизию. В `upgrade` ревизии 4 → 8 → 9, один `SETTLE`, сверка пройдена. `resumeOperation` после обрывов при создании коммита, возврате и синхронизации сверяет фактический HEAD и состояние Argo CD, исключает повтор коммитов и хуков. При неизвестном владельце или посторонней ревизии [оператор останавливается](runbooks/cluster-rollback.md).
- **K3, K4 · KUBE-03, KUBE-05.** Вместо единственной цели Service `independentSeries` и `scale` подтвердили отдельные цели API: 1 → 2 → 1 и затем одну новую после замены Pod. Для двух реплик зафиксировано 20 995 запросов, p95 общей гистограммы 21,33 мс. Проверены worker и [связь двух процессов в трассе](RUNBOOK.md#signals). До публикации файлов предыдущая вкладка получала 404 для JS. В `composeAssets` и `webUpgrade` переход A → B → A через Nginx и Traefik сохранил модули `4aeb4314…` и `2d04d515…`: HTTP 200, MIME, SHA-256 и раскрытие записи аудита. В kind проверено и пересечение готовых реплик.
- **D1 · BASE-07.** Проверка «из README доступны путь ставки, full, проверка отказа и измерения» обнаружила пропущенную прямую ссылку на путь ставки. В [README](../README.md) доступны все четыре перехода. Проверены ссылки и команды, 9 диаграмм отрисованы локально в Chromium. Добавлены обезличенные снимки Grafana и Jaeger.

### Как получены результаты

Команды выполнялись последовательно из корня. До запуска проверены бюджеты `pnpm k8s:budget` для каждого профиля, включая `--profile full --observability` и `--gitops`. В первой команде приёмки каждый шаг запускается через `scripts/evidence.mjs`. Последние три запуска ниже относятся к продолжению после сбоя.

```sh
unset TF_KIND TF_STACK DATABASE_URL REDIS_URL KUBECONFIG
export CI=true NX_DAEMON=false NX_NO_CLOUD=true NX_SKIP_NX_CACHE=true NEXT_TELEMETRY_DISABLED=1
export TF_RACE_SEED=457 GOTOOLCHAIN=local GOTELEMETRY=off
export TF_ENVIRONMENT='Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7'
before=$(node scripts/docs.mjs --version)
pnpm platform:check --through 4.0
node scripts/evidence.mjs "$TF_ENVIRONMENT" pnpm test:race
node scripts/evidence.mjs "$TF_ENVIRONMENT" pnpm test:observability
node scripts/evidence.mjs "$TF_ENVIRONMENT" pnpm k8s:test:profiles
node scripts/docs.mjs --record "$before" 'pnpm k8s:test:profiles' "linux/x64 Node v26.15.1 $TF_ENVIRONMENT" fail KUBE-10
node scripts/evidence.mjs --report \
  test:integration=FIN-01,FIN-02,FIN-03,FIN-04,FIN-05,FIN-06,AUTH-01,AUTH-02,AUTH-03,AUTH-04,LOT-01,LOT-02,BID-01,BID-02,BID-03,IDEM-01,IDEM-02,RACE-01,RACE-02,RACE-03,RACE-04,RACE-05,RACE-06,FAIL-01,FAIL-02,FAIL-03,FAIL-04,REP-01,BASE-05,BASE-08,EV-01,EV-02,NT-01,NT-03 \
  test:smoke=FIN-01,OPS-01,BASE-08 \
  test:e2e=AUTH-01,AUTH-02,AUTH-04,IDEM-01,LIVE-01,LIVE-02,LIVE-03,UI-01,BASE-02,BASE-03,BASE-04,KUBE-03 \
  test=LOT-03,BASE-03,SE-06 \
  arch:check=BASE-01,BASE-06,BASE-07,BASE-08 \
  test:load=BASE-08 \
  demo:proof=BASE-08 \
  test:events=EV-03,EV-04,EV-05,EV-06,EV-08,EV-09 \
  events:check=EV-07 \
  test:go:contracts=EV-07 \
  test:go:race=EV-07,AN-02,AN-03,AN-05 \
  test:notifications=NT-01,NT-02,NT-03 \
  test:analytics=AN-01,AN-02,AN-03,AN-04,AN-05,AN-06,AN-07,AN-08 \
  test:search=SE-01,SE-02,SE-03,SE-04,SE-05,SE-06,SE-07,SE-08 \
  search:evaluate=SE-09 \
  k8s:check=KUBE-01 \
  k8s:test:core=KUBE-02,KUBE-03,KUBE-04,KUBE-05,KUBE-06,KUBE-07,KUBE-08 \
  k8s:test:gitops=KUBE-09 \
  k8s:test:profiles=KUBE-10
```

После внесения записей: `pnpm docs:generate`, `cp docs/TRACEABILITY.md artifacts/traceability-r35.md`, `pnpm docs:generate`, `cmp artifacts/traceability-r35.md docs/TRACEABILITY.md`, `sha256sum docs/TRACEABILITY.md`, `pnpm docs:check`, `git diff --check HEAD`.

**Границы и следующий шаг.** Результаты относятся к локальным одноузловым стендам. Внешний CI не проверен. Для перехода со старой схемы выпуска нужны проверенная копия данных и перезагрузка старых вкладок. Поисковая эвристика различает только явно названные комплектующие. До вывода о цене записи событий и выгоде отдельных проекций нужны сопоставимые нагрузочные измерения с B1 и проверка восстановления под нагрузкой. Работы v5 не начинались.

```text
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm k8s:test:profiles | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | fail | KUBE-10
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm test:integration | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | FIN-01 FIN-02 FIN-03 FIN-04 FIN-05 FIN-06 AUTH-01 AUTH-02 AUTH-03 AUTH-04 LOT-01 LOT-02 BID-01 BID-02 BID-03 IDEM-01 IDEM-02 RACE-01 RACE-02 RACE-03 RACE-04 RACE-05 RACE-06 FAIL-01 FAIL-02 FAIL-03 FAIL-04 REP-01 BASE-05 BASE-08 EV-01 EV-02 NT-01 NT-03 | ["tests/integration/ledger/reconciliation.test.cjs#main","tests/integration/ledger/posting.test.cjs#checkPosting","tests/integration/auctions/golden.test.cjs#main","tests/integration/failures/transaction-rollback.test.cjs#rollback","tests/integration/contracts/http.test.cjs#run","tests/integration/identity/invitations.test.cjs#checkInvitations","tests/integration/identity/access.test.cjs#checkAccess","tests/integration/auctions/races.test.cjs#boundaries","tests/integration/auctions/races.test.cjs#wallets","tests/integration/auctions/races.test.cjs#cross","tests/integration/auctions/races.test.cjs#waitPastDeadline","tests/integration/auctions/races.test.cjs#closing","tests/integration/auctions/races.test.cjs#cancel","tests/integration/failures/restart-worker.test.cjs#restartWorker","tests/integration/failures/publisher-crash.test.cjs#recover","tests/integration/failures/publisher-crash.test.cjs#outage","tests/integration/reporting/reports.test.cjs#reports","tests/integration/ledger/schedule.test.cjs#verifySchedule","tests/integration/events/recipients.test.cjs#recipients"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm test:smoke | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | FIN-01 OPS-01 BASE-08 | ["tests/integration/database/role.test.cjs#verify","scripts/restore.mjs#verifyRestore"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm test:e2e | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | AUTH-01 AUTH-02 AUTH-04 IDEM-01 LIVE-01 LIVE-02 LIVE-03 UI-01 BASE-02 BASE-03 BASE-04 KUBE-03 | ["tests/e2e/session-context.mjs#verifyReportAccess","tests/e2e/session-context.mjs#revokeOnFocus","tests/e2e/session-context.mjs#verifySessionContext","tests/e2e/auction-round.mjs#exercise","tests/e2e/auction-round.mjs#fits","tests/e2e/previous-build.mjs#composeAssets"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm test | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | LOT-03 BASE-03 SE-06 | ["libs/backend/auction/test/trading.test.cjs#LOT-03: 31, 30, 8 секунд и жёсткая граница","apps/web/test/session-focus.test.mjs#BASE-03: неизвестный 403 скрывает данные до проверки и отменяет запоздалый ответ","apps/web/test/session-access.test.mjs#BASE-03: отказ операции не сбрасывает другую компанию и не перезагружает вкладку","apps/web/test/marketplace-session.test.mjs#SE-06: фокус и восстановление сети обновляют одну страницу без нового PIT","apps/web/test/marketplace-session.test.mjs#SE-06: 32 каталога обновляют видимые карточки без новых PIT и смены курсора"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm arch:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | BASE-01 BASE-06 BASE-07 BASE-08 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs.test.mjs#BASE-07: из README доступны путь ставки, full, проверка отказа и измерения","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm test:load | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | BASE-08 | ["scripts/load.mjs#verifyBaseline"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm demo:proof | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | BASE-08 | ["tests/demo/demo-proof.cjs#main"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm test:events | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-03 EV-04 EV-05 EV-06 EV-08 EV-09 | ["tests/integration/events/events.test.cjs#brokerOutage","tests/integration/events/events.test.cjs#ackCrash","tests/integration/events/events.test.cjs#ordering","tests/integration/events/recovery.cjs#quarantine","tests/integration/events/archive.test.cjs#upgrade","tests/integration/events/recovery.cjs#lostRange"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm events:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-07 | ["tests/contracts/events/events.test.mjs#EV-07: канонические суммы, версии, закрытый документ и совместимый читатель"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm test:go:contracts | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-07 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm test:go:race | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | EV-07 AN-02 AN-03 AN-05 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility","tradeflow.local/analytics/internal/ingestion#TestPrefix","tradeflow.local/analytics/internal/recovery#TestReportMeasurementScope","tradeflow.local/analytics/internal/httpapi#TestContext"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm test:notifications | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | NT-01 NT-02 NT-03 | ["tests/integration/notifications/notifications.test.cjs#crash","tests/integration/notifications/notifications.test.cjs#recover","tests/integration/notifications/notifications.test.cjs#rollback"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm test:analytics | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | AN-01 AN-02 AN-03 AN-04 AN-05 AN-06 AN-07 AN-08 | ["tests/integration/analytics/analytics.test.cjs#golden","tests/integration/analytics/analytics.test.cjs#restart","tests/integration/analytics/analytics.test.cjs#incident","tests/integration/analytics/analytics.test.cjs#conflicts","tests/integration/analytics/http.test.cjs#integrity","tests/integration/analytics/analytics.test.cjs#reorder","tests/integration/analytics/http.test.cjs#reports","tests/integration/analytics/http.test.cjs#revoke","tests/integration/analytics/http.test.cjs#outage","tests/integration/analytics/recovery.test.cjs#recover","tests/integration/analytics/recovery.test.cjs#dimensions","tests/integration/analytics/recovery.test.cjs#closingAtBoundary","tests/integration/analytics/recovery.test.cjs#liveAnalytics","tests/e2e/analytics.mjs#browser","tests/integration/analytics/http.test.cjs#partial","tests/integration/analytics/http.test.cjs#activity"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm test:search | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | SE-01 SE-02 SE-03 SE-04 SE-05 SE-06 SE-07 SE-08 | ["tests/integration/search/search.test.cjs#shadow","tests/e2e/search.mjs#catalogBrowser","tests/integration/search/search.test.cjs#replay","apps/search/test/search.test.cjs#SE-04: после частичного отказа повторяется только 429, неожиданный размер ответа останавливает пакет","tests/integration/search/pages.test.cjs#pages","tests/integration/search/pages.test.cjs#snapshotBudget","tests/e2e/search.mjs#emptyNavigation","tests/e2e/search.mjs#continuationBrowser","tests/integration/search/pages.test.cjs#outage","tests/integration/search/pages.test.cjs#generations","tests/integration/search/pages.test.cjs#recoverSwitch","tests/integration/search/pages.test.cjs#liveSwitch","tests/integration/search/pages.test.cjs#lostSwitchRange"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm search:evaluate | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | SE-09 | ["tests/integration/search/evaluate.test.cjs#evaluate"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm k8s:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-01 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm k8s:test:core | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-02 KUBE-03 KUBE-04 KUBE-05 KUBE-06 KUBE-07 KUBE-08 | ["deploy/tests/core.mjs#coldStart","deploy/tests/edge.mjs#originCheck","deploy/tests/edge.mjs#edgeRound","deploy/tests/upgrade.mjs#webUpgrade","deploy/tests/rolling.mjs#rolling","deploy/tests/discrepancy.mjs#discrepancy","deploy/tests/scale.mjs#scale","deploy/tests/network.mjs#independentSeries","deploy/tests/network.mjs#network","deploy/tests/network.mjs#telemetry","deploy/tests/resume.mjs#resumeWithData","deploy/tests/upgrade.mjs#upgrade"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm k8s:test:gitops | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-09 | ["deploy/tests/gitops.mjs#gitopsRound","deploy/tests/gitops.mjs#resumeOperation"]
TF-RUN | sha256:30fef67409f0502c9c462c56f61fc628fdafefe42cd55cd5ba3b196e71b993e0 | pnpm k8s:test:profiles | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, Go 1.27.5, ClickHouse 26.8, OpenSearch 3.5.0, Chromium, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Argo CD 3.6.7 | pass | KUBE-10 | ["deploy/tests/profiles.mjs#profileRounds","deploy/tests/projection-rollback.mjs#projectionRollback"]
```

<a id="r36"></a>

## R36 · 27.12.2026 · Headlamp для оператора стенда

**Целевая проверка KUBE-01 и KUBE-11**, 20:14:21–20:19:24 UTC, `sha256:5aa98729f1f39e288e7f6626b4ba512ee7684347aa82b53fed67b1fd75f485c1`. `pnpm k8s:headlamp` открывает порт только на `127.0.0.1`. Для [удалённого входа](../deploy/README.md#headlamp) оператор отдельно открывает SSH-туннель. Сервер и оператор используют разные учётные записи. [Права оператора](../deploy/scripts/headlamp.mjs) ограничены пространством имён стенда. Для логов и удаления разрешены только имена Pod приложений, проверенные при входе по образу и цепочке владельцев.

В первом запуске Chromium за 30 секунд не дождался события `load`. Проверка теперь ждёт готовности формы входа и появления конкретной реплики. На отдельном временном стенде проверены вход, восемь обновлений панели за 39 секунд и завершение команды через `Ctrl+C`.

На новом одноразовом стенде `core` с Helm прошёл [headlampSession](../deploy/tests/headlamp.mjs): вход через форму в Chromium, события, CPU и память, логи и доступность кнопок `Show Logs` и `Delete`. Удаление `web` через API Headlamp в том же сеансе привело к замене Pod без изменения ревизии Helm. Для новой реплики доступ к логам и удалению закрыт до следующего входа. Запросы Secret, Pod чужого пространства имён и логов PostgreSQL получили HTTP 403. Проверка полномочий отклонила `exec`, чтение логов служебного Pod, удаление PostgreSQL, изменение Deployment и выдачу ролей. После выхода закрыт порт, удалены Job, файл токена с правами `0600`, учётная запись оператора, роль и её привязка.

Пройдены 29 тестов развёртывания, включая `operatorPolicy`, и 202 архитектурных теста. В [матрице](TRACEABILITY.md) для этой версии полностью подтверждены **5 из 82 критериев**: BASE-01, BASE-06, BASE-07, KUBE-01 и KUBE-11. Для BASE-08 выполнена только архитектурная проверка. Полная приёмка [R35](#r35) с 81 из 81 критерия относится к версии до добавления Headlamp.

```sh
environment='Docker Desktop, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Chromium, Headlamp 0.47.0'
pnpm k8s:budget --profile core --headlamp
pnpm lint
pnpm format:check
node scripts/evidence.mjs "$environment" pnpm k8s:check
node scripts/evidence.mjs "$environment" pnpm arch:check
flock -n artifacts env -u TF_KIND -u TF_STACK -u KUBECONFIG -u DATABASE_URL -u REDIS_URL CI=true NX_NO_CLOUD=true NX_DAEMON=false NEXT_TELEMETRY_DISABLED=1 node scripts/evidence.mjs "$environment" pnpm k8s:test:headlamp
node scripts/evidence.mjs --report arch:check=BASE-01,BASE-06,BASE-07,BASE-08 k8s:check=KUBE-01,KUBE-11 k8s:test:headlamp=KUBE-11 > artifacts/headlamp-report.md
pnpm docs:generate
cp -n docs/TRACEABILITY.md artifacts/traceability-r36.md
pnpm docs:generate
cmp artifacts/traceability-r36.md docs/TRACEABILITY.md
sha256sum docs/TRACEABILITY.md
pnpm docs:check
git diff --check HEAD
```

Удалены три одноразовых стенда и 12 тегов тестовых сборок. Сохранены 39 прежних записей образов, 10 прежних томов и официальный образ Headlamp. `TF_KIND=gate40 pnpm k8s:status` до и после очистки подтвердил паузу и прежний выпуск.

**Ограничения и следующий шаг.** При единственной реплике удаление Pod может прервать обслуживание: операция обходит PodDisruptionBudget. После принудительной остановки процесса может остаться локальный файл токена. Отдельно проверить SSH-туннель, вход на стенде Argo CD и отзыв доступа по истечении 30 минут при аварийном выходе. Полный прогон и нагрузочные профили отложены до отдельного запроса.

```text
TF-RUN | sha256:5aa98729f1f39e288e7f6626b4ba512ee7684347aa82b53fed67b1fd75f485c1 | pnpm arch:check | linux/x64 Node v26.15.1 Docker Desktop, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Chromium, Headlamp 0.47.0 | pass | BASE-01 BASE-06 BASE-07 BASE-08 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs.test.mjs#BASE-07: из README доступны путь ставки, full, проверка отказа и измерения","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда"]
TF-RUN | sha256:5aa98729f1f39e288e7f6626b4ba512ee7684347aa82b53fed67b1fd75f485c1 | pnpm k8s:check | linux/x64 Node v26.15.1 Docker Desktop, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Chromium, Headlamp 0.47.0 | pass | KUBE-01 KUBE-11 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles","deploy/tests/headlamp.test.mjs#operatorPolicy"]
TF-RUN | sha256:5aa98729f1f39e288e7f6626b4ba512ee7684347aa82b53fed67b1fd75f485c1 | pnpm k8s:test:headlamp | linux/x64 Node v26.15.1 Docker Desktop, kind 0.33.0, Kubernetes 1.35.8, Helm 3.22.2, Chromium, Headlamp 0.47.0 | pass | KUBE-11 | ["deploy/tests/headlamp.mjs#headlampSession"]
```

<a id="r37"></a>
## R37 · 27.12.2026 · Доступ OpenSearch к сертификатам при разных UID

SE-05, рабочая копия поверх `f99196b`. С прежними файловыми монтированиями узел OpenSearch 3.5.0 (UID 1000) завершался с `Unable to read the file ca.pem`, когда файлы `0600` принадлежали UID 1001. Ошибка совпала с [ошибкой в CI](https://github.com/97Dmitry/trade-flow/actions/runs/52169831563/job/161322092630). Фактический UID того runner не установлен.

Теперь `prepareConfig` передаёт шесть файлов через стандартный ввод одноразового контейнера без сети. Пользователь образа создаёт закрытые файлы в томе конфигурации. Узел подключает его только для чтения. Клиентам Compose доступен отдельный том с `ca.pem`. Ключ CA в контейнеры не передаётся. Сохранение томов при остановке описано в [инструкции поиска](runbooks/search-reindex.md).

До исправления проверки Compose и `privateConfig` выявили отсутствие отдельного тома. После исправления дополнительно проверен запуск только узла OpenSearch в конфигурациях `search` и `full` с UID 1001 у запускающего процесса и 1000 у узла: ключ узла `0600`, TLS без авторизации — `401`, с правами подготовки — `200`. Повторная подготовка успешна. После удаления одноразовых стендов сохранились те же 10 томов.

Проверки: `pnpm arch:check` — 204/204; `pnpm test:search` — 13/13 модульных проверок и три изолированных запуска с `privateConfig`, включая браузер, восстановление и лимит PIT. Собраны свидетельства для SE-01…08 и архитектурной части BASE-01, BASE-06…08.

```sh
environment='Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, OpenSearch 3.5.0, Chromium'
env CI=true NX_DAEMON=false NX_NO_CLOUD=true TMPDIR=/tmp/opencode node scripts/evidence.mjs "$environment" pnpm arch:check
flock -n artifacts env -u DATABASE_URL -u REDIS_URL -u TF_STACK -u TF_KIND CI=true NX_DAEMON=false NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1 TMPDIR=/tmp/opencode node scripts/evidence.mjs "$environment" pnpm test:search
node scripts/evidence.mjs --report arch:check=BASE-01,BASE-06,BASE-07,BASE-08,SE-05 test:search=SE-01,SE-02,SE-03,SE-04,SE-05,SE-06,SE-07,SE-08
pnpm lint
pnpm format:check
pnpm docs:generate
pnpm docs:check
git diff --check HEAD
```

Следующий шаг после публикации — подтвердить `events (search)` на GitHub Actions. Удалённый запуск, `pnpm search:evaluate`, `pnpm smoke:search` и общая приёмка на этой версии не выполнялись.

```text
TF-RUN | sha256:5e3b512a018c34579ab617f97b6e34993802ca774254a9b8202c711ef803ec03 | pnpm arch:check | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, OpenSearch 3.5.0, Chromium | pass | BASE-01 BASE-06 BASE-07 BASE-08 SE-05 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs.test.mjs#BASE-07: из README доступны путь ставки, full, проверка отказа и измерения","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда","tests/architecture/platform.test.mjs#SE-05: OpenSearch отклоняет доступный группе ключ узла и символьную ссылку","tests/architecture/platform.test.mjs#SE-05: Compose передаёт клиентам поиска только сертификат CA"]
TF-RUN | sha256:5e3b512a018c34579ab617f97b6e34993802ca774254a9b8202c711ef803ec03 | pnpm test:search | linux/x64 Node v26.15.1 Docker Desktop, PostgreSQL 18, Redis 8, Kafka 4.2.1, OpenSearch 3.5.0, Chromium | pass | SE-01 SE-02 SE-03 SE-04 SE-05 SE-06 SE-07 SE-08 | ["tests/integration/search/search.test.cjs#shadow","tests/e2e/search.mjs#catalogBrowser","tests/integration/search/search.test.cjs#replay","apps/search/test/search.test.cjs#SE-04: после частичного отказа повторяется только 429, неожиданный размер ответа останавливает пакет","tests/support/opensearch.cjs#privateConfig","tests/integration/search/pages.test.cjs#pages","tests/integration/search/pages.test.cjs#snapshotBudget","tests/e2e/search.mjs#emptyNavigation","tests/e2e/search.mjs#continuationBrowser","tests/integration/search/pages.test.cjs#outage","tests/integration/search/pages.test.cjs#generations","tests/integration/search/pages.test.cjs#recoverSwitch","tests/integration/search/pages.test.cjs#liveSwitch","tests/integration/search/pages.test.cjs#lostSwitchRange"]
```

<a id="r38"></a>
## R38 · 28.12.2026 · v4.3 · Восстановление проекций и выпусков, отчёты и поиск

На старте `main` и `origin/main` указывали на `f99196b463ff999359188ff9cb8322b5adcc99ee`. В дереве были изменения R37 и локальные материалы задания. R37 сохранён отдельно (`7e245e0`). Работа велась в `fix/tradeflow-v4-3-recovery`. Порядок: A — F01, F03, F02; B — F04, F06, F08; C — F05, F07, F09; D — совместные сценарии и проверка выпуска. Правила ставок, проводки и порядок блокировок сделки не менялись.

### Регрессии

Файлы тестов и команды по каждому критерию перечислены в [матрице](TRACEABILITY.md). В таблице приведены точки, на которых можно воспроизвести дефекты.

| Задача и критерии | Наблюдение до исправления | Сценарий и реализация | Именованные проверки и команда |
| --- | --- | --- | --- |
| F01 · EV-09, AN-06, SE-08 | Повтор импорта нарушал уникальность группы. После ротации проверенный старт давал `RANGE_LOST` | [История и позиция](../specs/integration-events/replay.md): `validateProgress` проверяет фактическое следующее чтение и подтверждённую обработку; `sampleProgress` повторяет замер | `lostRange` — `pnpm test:events`; `liveAnalytics` — `pnpm test:analytics`; `lostSwitchRange` — `pnpm test:search` |
| F02 · EV-06, EV-09, AN-06, SE-08 | `OPEN_QUARANTINE` на A не позволял проверить замену | [Решение о замене](decisions/0012-projection-switch.md): `replacement` сверяет план, `verifyGeneration` фиксирует состояние и аудит под блокировкой | `replacement` — `pnpm test:analytics`; `replaceDamaged` — `pnpm test:search`; `quarantine` — `pnpm test:events` |
| F03 · AN-02…04, AN-06 | Фильтрация по ID снимка скрывала вторую продажу: в PostgreSQL 11 000 000 коп., в ClickHouse 22 000 000 | [Сверка](../specs/analytics/recovery.md): `Reader.atSnapshot` проверяет весь срез, `confirmAdditional` сопоставляет дополнения с журналом и фактами торгов | `bidirectional`, `closingAtBoundary`, `liveAnalytics` — `pnpm test:analytics` |
| F04 · KUBE-08, KUBE-09 | У неудачной B отсутствовал проверяемый переход к принятой A | [Возврат GitOps](decisions/0011-local-release.md): `recoverGit` связывает намерение с UID, ревизиями и проверенной копией; `publish` создаёт компенсирующий коммит | `failedRelease`, `resumeOperation` — `pnpm k8s:test:gitops` |
| F05 · SE-06, SE-07 | При остановке удалялся уже выданный PIT; можно было открыть новый во время завершения | [Продолжение страницы](../specs/search/pagination.md): `CatalogSnapshots.close` освобождает ресурсы реплики и оставляет выданный снимок до исходного срока | `pages`, `generations`, `snapshotBudget`, `replaceDamaged` — `pnpm test:search` |
| F06 · KUBE-08 | Чтение статуса требовало `deployed` | [Принятый и наблюдаемый выпуски](../specs/deployment/rollback.md): `observedRelease` возвращает состояние либо безопасную причину отсутствия данных | `pendingUpgrade`, `upgrade` — `pnpm k8s:test:core`; состояния и ошибки чтения — `pnpm k8s:check` |
| F07 · AN-06, AN-08 | Обёртка CLI теряла ключ контрольного среза | [Диагностика оператора](runbooks/analytics-rebuild.md): `newMismatch` сортирует и ограничивает детали, `reconciliation` проверяет контракт перед выводом | `operatorMismatch`, `dimensions` — `pnpm test:analytics`; отрицательные примеры — `pnpm arch:check` |
| F08 · KUBE-01, KUBE-05 | При пустом наборе целей выражение `up == 0` не давало сигнала | [Исчезновение роли](../specs/deployment/rollout.md): `TradeFlowRoleMissing` использует `absent` для каждой ожидаемой роли | `roleAlerts` — `pnpm k8s:check`; `promtool`, `roleFailure` — `pnpm k8s:test:core` |
| F09 · AN-03…05, AN-07, AN-08 | Отсутствующая февральская ставка скрывала подтверждённые 100% за январь | [Полнота доли](../specs/analytics/company-reports.md): `Check.Covers` проверяет границы периода и компанию, `Monitor.RetrySummary` повторяет чтение при изменении входов | `scoped`, `integrity`, `TestRevisionBarrier` — `pnpm test:analytics` |

### Между этапами

- Удаление данных Kafka проверялось по изменившемуся первому доступному смещению. Для повторного импорта используются манифест и сохранённая граница. Новый импорт проверяет доступность исходного диапазона. Миграция 0018 переносит подтверждённые границы и вводит журнал проверок; 0019 хранит происхождение восстановленных событий; 0020 связывает замену с группами и случаями карантина. Проверялись пустая БД и обновление со старой схемы.
- Дополнительная сверка показала, что предварительный просмотр при подтверждении мог создать новый план из-за опечатки в UUID. Теперь проверяется переданный хеш. Затерянный ответ после смены alias проверяется повтором с тем же UUID. В CLI отдельно проверена диагностическая строка с партицией и границами, посторонний текст скрывается.
- Изменение только времени сделки на 1 мс при сохранении старого времени закрытия создавало противоречие. Первоначально отчёт показывал 66,67%. Для такого лота период не доказан: процент скрывается. Отдельный тест с согласованным сдвигом обоих времён по-прежнему выявляет ошибку суточного и месячного срезов.
- В первом прогоне GitOps проверка отпечатка остановила сборку из-за правки исходников. В браузере дважды истекло ожидание списка при возврате назад до завершения перенаправления формы. Тест теперь дожидается канонического URL, результатов и значений фильтров до возврата. Эти попытки не засчитаны в результаты итогового дерева.
- На `sha256:4e81ced42c88e330ef1aadc1f9cc75aeb43a95fecc5b6ddf28ee01a7db001645` проверка Headlamp прошла реальное истечение токена, затем получила `403` через SSH. Тест менял порт в `Host`: закреплённый образ принял `127.0.0.1:4466` и отверг другой порт. Теперь на клиентской стороне SSH сохраняется порт 4466, временный порт выбирает `kubectl` на loopback тестового стенда. Занятый клиентский порт проверен отдельным отказом до открытия сеанса. Политика Headlamp сохранена.

### Совместные сценарии

**Строгое переключение.** В [сценарии аналитики](../tests/integration/analytics/recovery.test.cjs) для `tf.local.analytics.g0001 → tf.local.analytics.g0002 → tf.local.analytics.g0001` обе группы догнали конечную позицию каждой партиции. Смещения первой группы не уменьшились. С непустой очередью переход остановлен, при подмене суммы активной осталась `g0001`. После каждого успешного перехода единственная `active` в PostgreSQL и `meta.generation` ответа через NestJS совпали. В отчёте одна покупка на `11000000` коп. и доля 100%.

В [каталоге](../tests/integration/search/pages.test.cjs) группы `tf.local.search.g0002 → tf.local.search.g0003 → tf.local.search.g0002` соответствовали физическим индексам `tradeflow-auctions-v001-000002 → …000003 → …000002` под `tradeflow-auctions-read`. Проверены содержимое документов, состояние читателя и `committed = offset` по партициям обеих групп. При обрыве после изменения alias или фиксации в PostgreSQL повтор с исходным ID завершал ту же операцию. При неоднозначном alias каталог использовал PostgreSQL.

**Kafka, замена и сверка.** В `liveAnalytics` штатная смена `g0001 → g0002` и возврат `g0002 → g0001` прошли с настоящей продажей во время каждой проверки. В обоих случаях четырём дополнительным фактам соответствовал один пакет проверки в PostgreSQL. Полное время переходов — 2967 и 2639 мс. После первой продажи и конкурентной продажи той же цены повторная доставка сохранила `22000000` коп. При замене после ротации лишняя продажа заблокировала `g0006`, открытые случаи исходной группы сохранились. Для `tf.local.analytics.g0001 → tf.local.analytics.g0007` решение `committed` записано один раз. Позиции `auctions` по партициям 0…5: `[0,0,0,4,5,4]`, `settlements`: `[0,0,0,1,1,1]`, каналы восстановления — нули. До и после замены читатель показал три контрольные сделки на `22011000` коп.:

- `936eb59c-96c4-4143-abeb-ab347699f1f3` — `11000000`;
- `abed0a12-4f7f-4cf3-a83d-6c81f1efc1b9` — `11000`;
- `be1d5e51-8986-40f0-94e6-bf74583c05e6` — `11000000`.

**Поиск и продолжение страниц.** Во время обычного переключения и возврата поступило 11 фактов. После ротации `tradeflow-auctions-read` проходил через `tradeflow-auctions-v001-000002 → …000005 → …000002`. Для повреждённой `tf.local.search.g0002` кандидат `g0006` отклонён, `g0007` принят. После обрыва ответа фактический индекс `tradeflow-auctions-v001-000007` совпал с решением `committed`; позиции `search-documents` — `[1,9,8,2,6,1]`, канал восстановления — нули. Потеря непрочитанного диапазона в партиции потребовала свежего снимка `g0008`, старое смещение не сдвинуто вручную. Читатель перешёл на `tradeflow-auctions-v001-000008`. При недоказанном источнике `g0009` не принят.

После `SIGTERM` здоровый курсор воспроизводил страницу на новой реплике. Для повреждённого поколения получен `409 SEARCH_RESTART_REQUIRED`. В `snapshotBudget` четыре замера дали по 32 активных снимка, 96 пакетов, при достижении лимита 128 открытие отклонено, после истечения осталось 0.

**Оператор и отчёт.** Проверены отдельное и смешанное расхождения контрольных срезов по цепочке CLI → TypeScript → Go. Оператор получил проверенные ключи, активация отклонена. Через NestJS и браузер при общем `incomplete` январская доля сохранилась на уровне 100%, у проигравшего — 0%. До подтверждения февральской ставки за оба месяца процент отсутствовал, после доставки и повтора — 50%. При изменении данных между чтениями один повтор с общей границей сохранил подтверждённый результат. Отдельно проверены восемь одновременных читателей под `-race`.

На одинаковом малом наборе `scoped` первый запрос занял 308,37 мс до исправления и 363,64 мс после, среднее десяти последующих — 61,92 и 60,02 мс соответственно. При стабильном срезе число запросов ClickHouse не изменилось: четыре с пустым кешем проверки, три с заполненным. Если версия изменилась, добавляются один совместный запрос отчёта и целостности и одна повторная проверка версии. Эти замеры характеризуют локальный сценарий, по ним нельзя судить о предельной нагрузке.

### Как повторить проверки

Отпечаток исходников: `sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec`. Итоговый прогон начат на `175b305333060c48215bb9df8b06fcc9a1ec2ca7`. В дереве оставались предварительно сгенерированная матрица и неотслеживаемые локальные материалы задания. Матрица и журнал исключены из входов отпечатка. Для архива этого коммита и рабочего дерева получен один и тот же отпечаток.

Команды выполнялись из корня последовательно с блокировкой каталога `artifacts`. Для повторения подготовьте этот каталог, задайте `TF_BIN` с путём к `helm`, `kind` и `kubectl`, а также `TF_TMP` с путём к приватному временному каталогу. Для миграций использовался изолированный экземпляр PostgreSQL. При изменении схемы ответа сначала выполнен `pnpm api:generate`.

```sh
set -eu
umask 077
unset DATABASE_URL REDIS_URL TF_STACK TF_KIND DOCKER_HOST KUBECONFIG
export PATH="$TF_BIN:$PATH" TMPDIR="$TF_TMP"
export NX_NO_CLOUD=true NX_DAEMON=false NX_SKIP_NX_CACHE=true CI=true NEXT_TELEMETRY_DISABLED=1
environment='WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium'
exec 9<artifacts
flock -n 9
node scripts/docs.mjs --version
for task in lint format:check typecheck arch:check events:check test:go:contracts \
  test:go:race check:go api:check test k8s:check
do
  node scripts/evidence.mjs "$environment" pnpm "$task"
done
pnpm k8s:budget --profile core --headlamp
node scripts/evidence.mjs "$environment" pnpm k8s:test:headlamp
for task in test:events test:notifications test:race test:analytics test:search \
  test:dev test:e2e test:observability
do
  node scripts/evidence.mjs "$environment" pnpm "$task"
done
```

Архитектурные тесты — 209/209, `pnpm test` — 119/119, статические проверки Kubernetes — 33/33. В `test:race` прошли 20 серий RACE-01…06. Для `test:search` проверены три изолированных запуска с правами `0600` на конфигурацию узла. Для `test:analytics` проверены Go с детектором гонок, пересборка, сверка, HTTP и браузер.

В обычном `test:go:race`, в том числе внутри `test:analytics`, два теста пропускаются без изолированных сервисов. Их запускают интеграционные сценарии `test:analytics`. Для [TestRevisionBarrier](../apps/analytics/internal/clickhouse/integrity_test.go) это [revisionBarrier](../tests/integration/analytics/http.test.cjs) в составе `scoped` с тестовым бинарным файлом, собранным с `-race`. Для [TestInterrupt](../apps/analytics/internal/kafka/consumer_test.go) это [restart](../tests/integration/analytics/analytics.test.cjs): после `INSERTED` процесс остановлен через `SIGKILL`. После повтора и восстановления из архива при 18 физических строках остались три ставки и одна сделка.

В `pnpm test:dev` вложенная сборка `build:server` использовала локальный кеш Nx для 14 целей `build`: [скрипт](../scripts/dev.mjs) задаёт собственное окружение сборки. [verifyDevSsr](../tests/e2e/dev-ssr.mjs) выполнил запросы каталога и карточки, включая проверки гостя и чужой компании. Этот сценарий относится к регрессиям ревью и не даёт отдельного подтверждения в матрице приёмки.

### Одноразовые кластеры

Для следующих команд использованы те же `environment` и параметры запуска. Перед каждым стендом проверялся бюджет, профили запускались последовательно.

```sh
pnpm k8s:budget --profile core --observability
node scripts/evidence.mjs "$environment" pnpm k8s:test:core
pnpm k8s:budget --gitops
node scripts/evidence.mjs "$environment" pnpm k8s:test:gitops
for profile in events analytics search; do pnpm k8s:budget --profile "$profile"; done
pnpm k8s:budget --profile full --observability
node scripts/evidence.mjs "$environment" pnpm k8s:test:profiles
```

**Helm и мониторинг.** На принятой ревизии 4 два чтения статуса показали `pending-upgrade` ревизии 5, прежнюю цель и один ID перехода. Содержимое локального файла не изменилось. Отказ `9999_reject.sql` привёл к автоматическому возврату на ревизии 6. Проверены последующий выпуск 8, откат 9, финансовая сверка и единственный `SETTLE`. В `resumeWithData` после замены Pod PostgreSQL подключился прежний PVC: две ставки, одна сделка, один расчёт. Этот сценарий выполнен внутри `pnpm k8s:test:core`. Отдельный `pnpm k8s:test:resume` требует уже созданного стенда.

`promtool` проверил правила всех пяти профилей. При двух недоступных целях worker Prometheus показал два `up=0`. На момент замера один `TradeFlowScrapeDown` был в состоянии `firing`, второй — `pending`; `TradeFlowRoleMissing` оставался `inactive`. После восстановления обе цели дали `up=1`. При переходе `2 → 1 → 0 → 1` сигнал отсутствия роли сработал только при пустом списке целей после выдержки 90 с и снялся после возвращения worker.

**Первая попытка GitOps.** На итоговом отпечатке Argo CD достиг `Synced/Healthy`, но проброс порта Headlamp завершился до выдачи токена. В отчёте для Pod Headlamp зафиксирован `Evicted`. По сохранённой диагностике причину вытеснения установить нельзя. Условия проверены повторно: `pnpm k8s:budget --gitops --headlamp` показал бюджет 10 144 МиБ и расчётный остаток 5441 МиБ. После `pnpm k8s:budget --gitops` на новом одноразовом стенде повторена вся команда `node scripts/evidence.mjs "$environment" pnpm k8s:test:gitops` без изменения исходников. Повтор завершился успешно за 1565 с.

**Argo CD.** Отказ PreSync повторили на двух выпусках B. SHA приведены для изолированного репозитория стенда. В обоих случаях после обрывов запись операции восстановлена, проверены хуки, статика, образы и финансовые данные. Фактически наблюдаемый SHA совпал с новым принятым SHA, сохранился один расчёт.

| Предыдущая версия P | Принятая A | Неудачная B | Возврат к содержимому A |
| --- | --- | --- | --- |
| Нет | `7b21082a9b3ddd2abba8165102d0a271dd1ba0b9` | `40aff518eb13177eb108d9e8d070fe46d8c48897` | `0932bf1f8ac85157896e1a3b4b0cf13008201af3` |
| `0932bf1f8ac85157896e1a3b4b0cf13008201af3` | `ba8e8e4a8f31234a4f3188f3c801665696eeb99c` | `2568f0cb40568fe37d84a5816ce6c9429d357cfe` | `f73dda181766ca9b2325613c81579065f736004e` |

В [gitopsRound](../deploy/tests/gitops.mjs) проверены дрейф worker и возврат `OutOfSync → Synced`, пауза, повторный запуск и обычный откат. После восстановления установлен исправленный выпуск `b575a85db7b674076c790d95664bfb475b510bb2`. Посторонний коммит остановил следующее обновление без смены принятого выпуска. Сохранились история ставок и сделок, контрольные суммы финансовых данных.

**Профили (KUBE-10).** За 2839 с [profileRounds](../deploy/tests/profiles.mjs) прошёл `events`, `analytics`, `search` и `full` на отдельных стендах. Для каждого профиля проверены сделка, один повтор доставки, одно уведомление, сохранение отметки прочтения и финансовая сверка. При возобновлении `full` сохранились все 42 позиции с идентификаторами топиков, идентификатор KRaft, PVC и тома PostgreSQL, Kafka, ClickHouse и OpenSearch. Redis был создан заново. Проекции совпали с исходными, расчёт остался один.

В [projectionRollback](../deploy/tests/projection-rollback.mjs) отставание индексатора и затем неверный хеш документа при нулевом отставании по отдельности блокировали откат `search`. После прерывания уже выполненного отката два чтения показали принятую прежнюю версию и наблюдаемый целевой тег в состоянии `deployed` на следующей ревизии Helm. ID перехода и файл состояния не изменились. Повтор завершил операцию без новой ревизии. Проверены три дополнительные ставки, один новый расчёт, отсутствие активного резерва по лоту, сохранение прежних сделок и отсутствие регресса позиций.

**Headlamp (KUBE-11).** На одноразовом `core` команда `pnpm k8s:test:headlamp` заняла 2074 с. В [crash](../deploy/tests/headlamp.mjs) `TokenReview` сначала подтвердил полномочия. Оператора завершили через `SIGKILL`, до истечения токена оставалось 1799 с при лимите 1800 с. Файл с правами `0600` пережил остановку. После реального истечения срока Job и ServiceAccount исчезли, `TokenReview` отклонил старый токен, порт 4466 был закрыт. Следующий запуск удалил подтверждённые файлы завершённой сессии и выдал новые полномочия. В [staleSession](../deploy/tests/headlamp.test.mjs) отдельно проверены действующий сеанс, чужой и изменённый файлы, символическая и жёсткая ссылки, смена UID namespace и отпечатка kubeconfig.

В [headlampSession](../deploy/tests/headlamp.mjs) выполнен вход в Chromium через [локальный OpenSSH](../deploy/tests/ssh-loopback.mjs). Оба проброса слушали только loopback, внешний SSH-сервер не использовался. Занятый порт 4466 привёл к отказу до передачи управления сеансу. Оператор ограничен своим namespace и проверенными Pod выпуска; Secret и exec недоступны. При замене единственной реплики `web` зафиксированы перерыв в доступности формы входа и её восстановление. Новый Pod не унаследовал разрешения на удаление и чтение логов. После штатного выхода проверены отзыв разрешений, удаление файла и закрытие порта. В `argoHeadlamp` проверены вход через loopback и ограничения оператора на стенде Argo CD. В обоих режимах принятая ревизия сохранилась.

**Уборка.** После завершения сценариев тестовых контейнеров не осталось. Удалены 63 временных тега итогового прогона: 61 сопоставлен со строками сборки, ещё два — с тестовыми образами `cli` и `web` из `pendingUpgrade` того же стенда. После уборки набор из 40 исходных записей образов и перечень 10 томов Docker совпали с исходными. Из каталогов стендов остался только существовавший ранее `gate40`. Локальные журналы прогонов в Git не включены.

### Свидетельства и границы проверки

Пройдены 23 команды в одной среде на одном отпечатке. Подтверждены все 17 критериев, связанных с девятью исправлениями и регрессией KUBE-11: EV-06, EV-09, AN-02, AN-03, AN-04, AN-05, AN-06, AN-07, AN-08, SE-06, SE-07, SE-08, KUBE-01, KUBE-05, KUBE-08, KUBE-09, KUBE-11. По полному реестру есть результаты всех обязательных проверок для **46 из 82** критериев. Для остальных 36 на этом отпечатке отсутствует как минимум одна из команд: `pnpm demo:proof`, `pnpm search:evaluate`, `pnpm test:integration`, `pnpm test:load`, `pnpm test:smoke`. Результаты R35–R37 относятся к своим версиям.

Повторные генерации `docs/TRACEABILITY.md` дали одинаковые байты, SHA-256 `ec943dff369147d84e435b9e3f3cb5373295415f733001bae306ccb442ce37d8`. `pnpm docs:check` проверил 79 документов и 82 требования. `git diff --check` завершился без ошибок.

Для общей приёмки по отдельному запросу: `TF_ENVIRONMENT="$environment" pnpm platform:check --through 4.0`. Нагрузочные профили не запускались.

Первые три строки ниже фиксируют остановки на предыдущих версиях: расхождение дат в `dimensions`, таймаут перехода назад в `catalogBrowser` и отказ Headlamp при несовпадении порта в заголовке Host. Четвёртая строка — первая неудачная попытка GitOps на итоговой версии. Для той же среды и версии учтён результат повторного запуска команды целиком. Успешные строки получены после сверки именованных проверок:

```sh
node scripts/evidence.mjs --report \
  test:e2e=AUTH-01,AUTH-02,AUTH-04,IDEM-01,LIVE-01,LIVE-02,LIVE-03,UI-01,BASE-02,BASE-03,BASE-04,KUBE-03 \
  test=LOT-03,BASE-03,SE-06 \
  arch:check=BASE-01,BASE-06,BASE-07,BASE-08,EV-09,AN-06,SE-05,SE-08 \
  test:events=EV-03,EV-04,EV-05,EV-06,EV-08,EV-09 \
  events:check=EV-07 \
  test:go:contracts=EV-07 \
  test:go:race=EV-07,AN-02,AN-03,AN-05 \
  test:notifications=NT-01,NT-02,NT-03 \
  test:analytics=AN-01,AN-02,AN-03,AN-04,AN-05,AN-06,AN-07,AN-08 \
  test:search=SE-01,SE-02,SE-03,SE-04,SE-05,SE-06,SE-07,SE-08 \
  k8s:check=KUBE-01,KUBE-11
node scripts/evidence.mjs --report \
  k8s:test:core=KUBE-02,KUBE-03,KUBE-04,KUBE-05,KUBE-06,KUBE-07,KUBE-08 \
  k8s:test:gitops=KUBE-09,KUBE-11 \
  k8s:test:profiles=KUBE-10 \
  k8s:test:headlamp=KUBE-11
pnpm docs:generate
sha256sum docs/TRACEABILITY.md
pnpm docs:generate
sha256sum docs/TRACEABILITY.md
pnpm docs:check
git diff --check
```

```text
TF-RUN | sha256:7cb9a41a7b520843ba50a5cd6c15738c83114cdae48c62f3cd1f47d045efd4ea | pnpm test:analytics | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | fail | AN-06
TF-RUN | sha256:a2d7df1338013421723a926a9b9a37dcdc4bd72f3003cf97c18eefbceda5fa96 | pnpm test:search | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | fail | SE-01 SE-05
TF-RUN | sha256:4e81ced42c88e330ef1aadc1f9cc75aeb43a95fecc5b6ddf28ee01a7db001645 | pnpm k8s:test:headlamp | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | fail | KUBE-11
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm k8s:test:gitops | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | fail | KUBE-09 KUBE-11
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm test:e2e | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | AUTH-01 AUTH-02 AUTH-04 IDEM-01 LIVE-01 LIVE-02 LIVE-03 UI-01 BASE-02 BASE-03 BASE-04 KUBE-03 | ["tests/e2e/session-context.mjs#verifyReportAccess","tests/e2e/session-context.mjs#revokeOnFocus","tests/e2e/session-context.mjs#verifySessionContext","tests/e2e/auction-round.mjs#exercise","tests/e2e/auction-round.mjs#fits","tests/e2e/previous-build.mjs#composeAssets"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm test | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | LOT-03 BASE-03 SE-06 | ["libs/backend/auction/test/trading.test.cjs#LOT-03: 31, 30, 8 секунд и жёсткая граница","apps/web/test/session-focus.test.mjs#BASE-03: неизвестный 403 скрывает данные до проверки и отменяет запоздалый ответ","apps/web/test/session-access.test.mjs#BASE-03: отказ операции не сбрасывает другую компанию и не перезагружает вкладку","apps/web/test/marketplace-session.test.mjs#SE-06: фокус и восстановление сети обновляют одну страницу без нового PIT","apps/web/test/marketplace-session.test.mjs#SE-06: 32 каталога обновляют видимые карточки без новых PIT и смены курсора"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm arch:check | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | BASE-01 BASE-06 BASE-07 BASE-08 EV-09 AN-06 SE-05 SE-08 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs.test.mjs#BASE-07: из README доступны путь ставки, full, проверка отказа и измерения","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда","tests/architecture/platform.test.mjs#EV-09: CLI показывает границу утраченной партиции и скрывает посторонний текст","tests/architecture/platform.test.mjs#AN-06: CLI проверяет диагностику Go и скрывает повреждённый ответ","tests/architecture/platform.test.mjs#AN-06: повтор замены после обрыва перезапуска читателя","tests/architecture/platform.test.mjs#SE-05: OpenSearch отклоняет доступный группе ключ узла и символьную ссылку","tests/architecture/platform.test.mjs#SE-05: Compose передаёт клиентам поиска только сертификат CA","tests/architecture/platform.test.mjs#SE-08: отзыв намерения требует своего UUID и доказанного отсутствия эффекта"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm test:events | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | EV-03 EV-04 EV-05 EV-06 EV-08 EV-09 | ["tests/integration/events/events.test.cjs#brokerOutage","tests/integration/events/events.test.cjs#ackCrash","tests/integration/events/events.test.cjs#ordering","tests/integration/events/recovery.cjs#quarantine","tests/integration/events/archive.test.cjs#upgrade","tests/integration/events/recovery.cjs#lostRange"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm events:check | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | EV-07 | ["tests/contracts/events/events.test.mjs#EV-07: канонические суммы, версии, закрытый документ и совместимый читатель"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm test:go:contracts | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | EV-07 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm test:go:race | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | EV-07 AN-02 AN-03 AN-05 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility","tradeflow.local/analytics/internal/ingestion#TestPrefix","tradeflow.local/analytics/internal/recovery#TestReportMeasurementScope","tradeflow.local/analytics/internal/httpapi#TestContext"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm test:notifications | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | NT-01 NT-02 NT-03 | ["tests/integration/notifications/notifications.test.cjs#crash","tests/integration/notifications/notifications.test.cjs#recover","tests/integration/notifications/notifications.test.cjs#rollback"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm test:analytics | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | AN-01 AN-02 AN-03 AN-04 AN-05 AN-06 AN-07 AN-08 | ["tests/integration/analytics/analytics.test.cjs#golden","tests/integration/analytics/analytics.test.cjs#restart","tests/integration/analytics/analytics.test.cjs#incident","tests/integration/analytics/analytics.test.cjs#conflicts","tests/integration/analytics/http.test.cjs#scoped","tests/integration/analytics/http.test.cjs#integrity","tests/integration/analytics/analytics.test.cjs#reorder","tests/integration/analytics/http.test.cjs#reports","tests/integration/analytics/http.test.cjs#revoke","tests/integration/analytics/http.test.cjs#outage","tests/integration/analytics/recovery.test.cjs#recover","tests/integration/analytics/recovery.test.cjs#dimensions","tests/integration/analytics/recovery.test.cjs#operatorMismatch","tests/integration/analytics/recovery.test.cjs#bidirectional","tests/integration/analytics/recovery.test.cjs#closingAtBoundary","tests/integration/analytics/recovery.test.cjs#liveAnalytics","tests/support/replacement.cjs#replacement","tests/e2e/analytics.mjs#browser","tests/integration/analytics/http.test.cjs#partial","tests/integration/analytics/http.test.cjs#activity"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm test:search | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | SE-01 SE-02 SE-03 SE-04 SE-05 SE-06 SE-07 SE-08 | ["tests/integration/search/search.test.cjs#shadow","tests/e2e/search.mjs#catalogBrowser","tests/integration/search/search.test.cjs#replay","apps/search/test/search.test.cjs#SE-04: после частичного отказа повторяется только 429, неожиданный размер ответа останавливает пакет","tests/support/opensearch.cjs#privateConfig","apps/search/test/pits.test.cjs#SE-06: остановка реплики сохраняет выданный PIT и отменяет открытие","tests/integration/search/pages.test.cjs#pages","tests/integration/search/pages.test.cjs#snapshotBudget","tests/e2e/search.mjs#emptyNavigation","tests/e2e/search.mjs#continuationBrowser","tests/integration/search/pages.test.cjs#outage","tests/integration/search/pages.test.cjs#generations","tests/integration/search/pages.test.cjs#recoverSwitch","tests/integration/search/pages.test.cjs#liveSwitch","tests/integration/search/pages.test.cjs#lostSwitchRange","tests/integration/search/pages.test.cjs#replaceDamaged"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm k8s:check | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | KUBE-01 KUBE-11 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles","deploy/charts/tradeflow/tests/charts.test.mjs#roleAlerts","deploy/tests/headlamp.test.mjs#operatorPolicy","deploy/tests/headlamp.test.mjs#staleSession"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm k8s:test:core | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | KUBE-02 KUBE-03 KUBE-04 KUBE-05 KUBE-06 KUBE-07 KUBE-08 | ["deploy/tests/core.mjs#coldStart","deploy/tests/edge.mjs#originCheck","deploy/tests/edge.mjs#edgeRound","deploy/tests/upgrade.mjs#webUpgrade","deploy/tests/rolling.mjs#rolling","deploy/tests/discrepancy.mjs#discrepancy","deploy/tests/scale.mjs#scale","deploy/tests/network.mjs#independentSeries","deploy/tests/network.mjs#roleFailure","deploy/tests/promtool.mjs#promtool","deploy/tests/network.mjs#network","deploy/tests/network.mjs#telemetry","deploy/tests/resume.mjs#resumeWithData","deploy/tests/upgrade.mjs#upgrade","deploy/tests/upgrade.mjs#pendingUpgrade"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm k8s:test:gitops | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | KUBE-09 KUBE-11 | ["deploy/tests/gitops.mjs#gitopsRound","deploy/tests/gitops.mjs#resumeOperation","deploy/tests/gitops.mjs#failedRelease","deploy/tests/headlamp.mjs#argoHeadlamp"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm k8s:test:profiles | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | KUBE-10 | ["deploy/tests/profiles.mjs#profileRounds","deploy/tests/projection-rollback.mjs#projectionRollback"]
TF-RUN | sha256:7108d8ed1861f20b7824c82e18a5f5a65c43ff55f7a2b59ff851c826327a3eec | pnpm k8s:test:headlamp | linux/x64 Node v26.15.1 WSL2, Docker Desktop 29.5.3 16 CPU 15585 MiB, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0, Go 1.27.5, kind 0.33.0, Chromium | pass | KUBE-11 | ["deploy/tests/headlamp.mjs#crash","deploy/tests/headlamp.mjs#headlampSession"]
```

<a id="r39"></a>
## R39 · 28.12.2026 · Переходы между разделами без перезагрузки

На `main` с HEAD `a993ef7f48f8727700485f2c75b6f57d1961c57f` проверены локальные изменения web, браузерных сценариев, реестра и документации. Отпечаток: `sha256:09f65a03733b12141b4ebe2d45697a6451741658240f9c2361d470a800a1f349`. Правила ставок, роли в API, схема БД и порядок расчёта не менялись.

**Воспроизведение.** На прежнем выпуске [guestNavigation](../tests/e2e/navigation.mjs) зафиксировал два запроса нового документа при переходе от входа к регистрации и обратно: `/register`, `/login`. Внутренние ссылки и GET-формы запускали обычную навигацию браузера. На `/reports/analytics` восстановление компании и уточнение дат через `location.replace` дополнительно загружали документ.

**Изменения.** Для [UI-02](TRACEABILITY.md#ui-02) ссылки, GET-формы и программные переходы используют маршрутизатор Next.js. Предварительная загрузка закрытых данных отключена. При выборе «Аналитика» браузер сразу передаёт 30 местных календарных дней. При прямом входе восстановление компании и дат уточняет текущую запись истории. [Общая шапка](../apps/web/app/_providers/platform-shell.tsx) сохраняет ссылки той же компании, пока загружается содержимое. После ухода со страницы запросы и подписки прекращаются. При возврате к уже показанному ответу [SessionProvider](../apps/web/app/_providers/session-provider.tsx) дожидается новой серверной проверки доступа. [Решение и ограничения](decisions/0005-organization-ssr.md).

**Проверки.** В Chromium сравнивали запросы навигации основного окна, `performance.timeOrigin` и ссылку «Торги» в DOM. Первая реализация сохраняла документ, но при задержке ответа меню исчезало. В отдельной проверке с имитацией задержки списка членств на 400 мс при ширине 1280 px было 27 кадров без меню при открытии аналитики. После исправления на производственной сборке (`pnpm --dir apps/web build`, `pnpm --dir apps/web start`) при ширинах 390 и 1280 px за переходы между «Мои лоты» и «Аналитика», «Назад», «Вперёд» и возврат после отзыва роли зафиксированы один документ, ноль кадров без меню и ноль ошибок страницы. Положение меню по вертикали оставалось 109 и 68 px соответственно.

На промежуточной версии `43adaed703…` проверка документации выявила пропущенный ID в сценарии; для ядра теперь проверяются 35 критериев, у R17 и R18 сохранено историческое число 34. `pnpm test` и `pnpm test:e2e` остановились на сборке web. Чтение параметров URL внутри индикатора загрузки вынесено под отдельную границу `Suspense`. В `pnpm test:search` при сортировке форма отправляла пустой `q`, а перенаправление пересоздавало ссылки меню. Теперь форма сразу строит тот же адрес, что и сервер. `emptyNavigation` проверяет отсутствие промежуточного запроса и сохранение ссылки. Неудачные попытки записаны отдельно.

В [сценариях с двумя компаниями](../tests/e2e/organization-context.mjs) проверены контекст вкладок, фильтры, переходы от каталога к лоту и кошельку. В [аналитике](../tests/e2e/analytics.mjs) (AN-07) прямой вход без параметров загрузил один документ. Проверены зона `Asia/Yekaterinburg`, период, месячная группировка, история цен и возврат к отчёту после отзыва роли владельца. Наблюдатель DOM не обнаружил прежнюю сводку до отказа в доступе. В [поиске](../tests/e2e/search.mjs) проверены три страницы без повторов, история и сброс курсора при смене сортировки.

Команды выполнялись последовательно из корня, без внешних настроек подключения:

```sh
unset DATABASE_URL REDIS_URL TF_STACK TF_KIND DOCKER_HOST KUBECONFIG
export TMPDIR=/tmp/opencode NX_NO_CLOUD=true NX_DAEMON=false NX_SKIP_NX_CACHE=true CI=true NEXT_TELEMETRY_DISABLED=1
environment='WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0'
for task in lint format:check typecheck arch:check test test:dev test:e2e test:analytics test:search; do
  node scripts/evidence.mjs "$environment" pnpm "$task"
done
node scripts/evidence.mjs --report arch:check=BASE-01,BASE-06,BASE-07,BASE-08,EV-09,AN-06,SE-05,SE-08 test=LOT-03,BASE-03,SE-06 test:e2e=AUTH-01,AUTH-02,AUTH-04,IDEM-01,LIVE-01,LIVE-02,LIVE-03,UI-01,UI-02,BASE-02,BASE-03,BASE-04,KUBE-03 test:analytics=AN-01,AN-02,AN-03,AN-04,AN-05,AN-06,AN-07,AN-08 test:search=SE-01,SE-02,SE-03,SE-04,SE-05,SE-06,SE-07,SE-08
```

Линтер, проверка формата (859 файлов) и типов прошли. `pnpm arch:check` — 209 проверок, `pnpm test` — 119 тестов в 13 группах без пропусков. `pnpm test:dev` повторно использовал 14 результатов сборки серверных пакетов из локального кеша Nx. Сценарий `verifyDevSsr` выполнялся: проверены SSR каталога и лота, HTTP и защита WebSocket.

На итоговой версии первый `pnpm test:e2e` превысил тайм-аут 9 с при параллельном повторном открытии карточки лота через `page.goto` после проверки восстановления связи (LIVE-03). В трассировке ошибок JavaScript не было. Причина задержки не установлена. Повтор `node scripts/evidence.mjs "$environment" pnpm test:e2e` с тем же кодом и тайм-аутом прошёл за 296 с. Зафиксированы все восемь отметок, в том числе `guestNavigation`, `verifyOrganizationContext` и `verifyReportAccess`.

На локальной производственной сборке с имитацией API проверена цепочка: анонимный вход по прямому адресу аналитики → вход владельца → аналитика с датами → «Мои лоты» → выход → «Назад» → вход с ролью `TRADER`. При ширинах 390 и 1280 px на всю цепочку загружен один документ. В обоих случаях в конце получен отказ, прежняя аналитика в DOM не появилась.

`pnpm test:analytics` и `pnpm test:search` прошли, подтверждено 20 и 16 именованных проверок соответственно. В обычном шаге Go без сервисов пропущены `TestRevisionBarrier` и `TestInterrupt`. Их сценарии с ClickHouse выполнены отдельно внутри `pnpm test:analytics` в `scoped` и `restart`.

**Обновление стенда.** Обновлён только `allservices`, профиль `full` с мониторингом. Перед выпуском проверены доступный бюджет, состояние Helm и совпадение принятой ревизии с наблюдаемой. Команды из корня:

```sh
export TF_KIND=allservices TMPDIR=/tmp/opencode NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1
pnpm --silent k8s:budget --profile full --observability
pnpm --silent k8s:status
pnpm --silent k8s:deploy
pnpm --silent k8s:status
```

Перед сменой приложений штатная проверка восстановила резервную копию во временную БД: схема `0020`, один расчёт, сверка проводок успешна, ожидающих доставок нет. Обе проверки `g0001` подтвердили `caught_up` для аналитики (24 партиции) и поиска (12). Принята ревизия Helm 5 вместо 3, инцидентов при обновлении нет. После выпуска готовы 18 из 18 подов, перезапусков нет, прежние девять PVC в состоянии `Bound`. При необходимости возврата к предыдущему выпуску действовать по [инструкции отката](runbooks/cluster-rollback.md).

На `http://127.0.0.1:18093` Chromium проверил `guestNavigation` и 12 прямых входов в закрытые разделы, в том числе два в аналитику. На каждый прямой вход пришёлся один HTML-документ, перенаправление на вход сохранило адрес. Переходы к регистрации и назад не добавили загрузок. Ошибок страницы и запросов аналитики от гостя нет. С Windows и WSL `/reports/analytics` и `/api/v1/health/ready` ответили `200`; анонимный `/api/v1/auctions` вернул `401`, внешний `/api/v1/metrics` — `404`. Проверены 17 текущих файлов JS и CSS входа и аналитики, 11 путей новые. Все 16 файлов прежнего выпуска доступны с теми же SHA-256.

**Границы проверки.** Закрытые сценарии проверены в изолированной среде. На `allservices` не использовались аккаунты участников и не создавались новые сделки. Для открытых до выпуска вкладок нужна однократная перезагрузка, чтобы получить новый клиент. Для текущего отпечатка подтверждено 25 из 83 критериев, включая UI-02 и AN-07. Полная приёмка и нагрузка не запускались. Следующий шаг при отдельной приёмке — `TF_ENVIRONMENT="$environment" pnpm platform:check --through 4.0` на изолированном стенде.

```text
TF-RUN | sha256:43adaed70373c5e07bf36b01dcce2a44885a2c4ccf2e7467c2edf03d404340d6 | pnpm arch:check | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | fail | BASE-07
TF-RUN | sha256:43adaed70373c5e07bf36b01dcce2a44885a2c4ccf2e7467c2edf03d404340d6 | pnpm test | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | fail | BASE-03
TF-RUN | sha256:43adaed70373c5e07bf36b01dcce2a44885a2c4ccf2e7467c2edf03d404340d6 | pnpm test:e2e | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | fail | UI-02
TF-RUN | sha256:43adaed70373c5e07bf36b01dcce2a44885a2c4ccf2e7467c2edf03d404340d6 | pnpm test:search | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | fail | SE-06
TF-RUN | sha256:09f65a03733b12141b4ebe2d45697a6451741658240f9c2361d470a800a1f349 | pnpm test:e2e | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | fail | LIVE-03
TF-RUN | sha256:09f65a03733b12141b4ebe2d45697a6451741658240f9c2361d470a800a1f349 | pnpm arch:check | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | BASE-01 BASE-06 BASE-07 BASE-08 EV-09 AN-06 SE-05 SE-08 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs.test.mjs#BASE-07: из README доступны путь ставки, full, проверка отказа и измерения","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда","tests/architecture/platform.test.mjs#EV-09: CLI показывает границу утраченной партиции и скрывает посторонний текст","tests/architecture/platform.test.mjs#AN-06: CLI проверяет диагностику Go и скрывает повреждённый ответ","tests/architecture/platform.test.mjs#AN-06: повтор замены после обрыва перезапуска читателя","tests/architecture/platform.test.mjs#SE-05: OpenSearch отклоняет доступный группе ключ узла и символьную ссылку","tests/architecture/platform.test.mjs#SE-05: Compose передаёт клиентам поиска только сертификат CA","tests/architecture/platform.test.mjs#SE-08: отзыв намерения требует своего UUID и доказанного отсутствия эффекта"]
TF-RUN | sha256:09f65a03733b12141b4ebe2d45697a6451741658240f9c2361d470a800a1f349 | pnpm test | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | LOT-03 BASE-03 SE-06 | ["libs/backend/auction/test/trading.test.cjs#LOT-03: 31, 30, 8 секунд и жёсткая граница","apps/web/test/session-focus.test.mjs#BASE-03: неизвестный 403 скрывает данные до проверки и отменяет запоздалый ответ","apps/web/test/session-access.test.mjs#BASE-03: отказ операции не сбрасывает другую компанию и не перезагружает вкладку","apps/web/test/marketplace-session.test.mjs#SE-06: фокус и восстановление сети обновляют одну страницу без нового PIT","apps/web/test/marketplace-session.test.mjs#SE-06: 32 каталога обновляют видимые карточки без новых PIT и смены курсора"]
TF-RUN | sha256:09f65a03733b12141b4ebe2d45697a6451741658240f9c2361d470a800a1f349 | pnpm test:e2e | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | AUTH-01 AUTH-02 AUTH-04 IDEM-01 LIVE-01 LIVE-02 LIVE-03 UI-01 UI-02 BASE-02 BASE-03 BASE-04 KUBE-03 | ["tests/e2e/session-context.mjs#verifyReportAccess","tests/e2e/session-context.mjs#revokeOnFocus","tests/e2e/session-context.mjs#verifySessionContext","tests/e2e/auction-round.mjs#exercise","tests/e2e/auction-round.mjs#fits","tests/e2e/navigation.mjs#guestNavigation","tests/e2e/organization-context.mjs#verifyOrganizationContext","tests/e2e/previous-build.mjs#composeAssets"]
TF-RUN | sha256:09f65a03733b12141b4ebe2d45697a6451741658240f9c2361d470a800a1f349 | pnpm test:analytics | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | AN-01 AN-02 AN-03 AN-04 AN-05 AN-06 AN-07 AN-08 | ["tests/integration/analytics/analytics.test.cjs#golden","tests/integration/analytics/analytics.test.cjs#restart","tests/integration/analytics/analytics.test.cjs#incident","tests/integration/analytics/analytics.test.cjs#conflicts","tests/integration/analytics/http.test.cjs#scoped","tests/integration/analytics/http.test.cjs#integrity","tests/integration/analytics/analytics.test.cjs#reorder","tests/integration/analytics/http.test.cjs#reports","tests/integration/analytics/http.test.cjs#revoke","tests/integration/analytics/http.test.cjs#outage","tests/integration/analytics/recovery.test.cjs#recover","tests/integration/analytics/recovery.test.cjs#dimensions","tests/integration/analytics/recovery.test.cjs#operatorMismatch","tests/integration/analytics/recovery.test.cjs#bidirectional","tests/integration/analytics/recovery.test.cjs#closingAtBoundary","tests/integration/analytics/recovery.test.cjs#liveAnalytics","tests/support/replacement.cjs#replacement","tests/e2e/analytics.mjs#browser","tests/integration/analytics/http.test.cjs#partial","tests/integration/analytics/http.test.cjs#activity"]
TF-RUN | sha256:09f65a03733b12141b4ebe2d45697a6451741658240f9c2361d470a800a1f349 | pnpm test:search | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | SE-01 SE-02 SE-03 SE-04 SE-05 SE-06 SE-07 SE-08 | ["tests/integration/search/search.test.cjs#shadow","tests/e2e/search.mjs#catalogBrowser","tests/integration/search/search.test.cjs#replay","apps/search/test/search.test.cjs#SE-04: после частичного отказа повторяется только 429, неожиданный размер ответа останавливает пакет","tests/support/opensearch.cjs#privateConfig","apps/search/test/pits.test.cjs#SE-06: остановка реплики сохраняет выданный PIT и отменяет открытие","tests/integration/search/pages.test.cjs#pages","tests/integration/search/pages.test.cjs#snapshotBudget","tests/e2e/search.mjs#emptyNavigation","tests/e2e/search.mjs#continuationBrowser","tests/integration/search/pages.test.cjs#outage","tests/integration/search/pages.test.cjs#generations","tests/integration/search/pages.test.cjs#recoverSwitch","tests/integration/search/pages.test.cjs#liveSwitch","tests/integration/search/pages.test.cjs#lostSwitchRange","tests/integration/search/pages.test.cjs#replaceDamaged"]
```

<a id="r40"></a>
## R40 · 28.12.2026 · Панель локального стенда, учебные торги и загрузка страниц

Основа — `main` на `a993ef7f48f8727700485f2c75b6f57d1961c57f` с локальной навигацией R39. Отпечаток рабочего дерева и выпуска: `sha256:454612b4fff32834135670e9e1f8c6d80adaa7b1c6d0490cade30935e71f98d9`. Код не публиковался.

### Изменения и проверки

- **DEV-01.** [Локальные команды](../specs/devtools.md) доступны владельцу активной компании при `--devtools`. Без флага нет отдельного процесса управления и доступа к панели. Контрольный канал проверяет локальный origin, сеанс, CSRF, пользователя и роль. Выдача 150 000 ₽ использует обычный журнал, аудит и бессрочную квитанцию в одной транзакции. HTTP-маршруты выдачи, изменение времени и принудительное назначение победителя отсутствуют.
- **DEV-02.** Три учебные компании создаются при явном запуске симуляции. Они публикуют лоты и делают встречные ставки на торгах владельца и друг друга через штатные команды. Остановка запрещает новые действия. Расчёт остаётся за worker. `verifyBots` проверяет обе группы лотов, баланс владельца, чужую попытку управления, остановку и отзыв сеанса.
- **UI-03.** [Разбор загрузки Next.js](decisions/0005-organization-ssr.md). Кошелёк с резервами и список «Мои лоты» теперь получают первую страницу на сервере после проверки компании. Устаревший курсор можно сбросить с сохранением фильтров. `verifyFirstScreen` читает HTML; `verifySkeleton` в Chromium проверяет появление и исчезновение скелетона, доступную подпись и отсутствие анимации при сокращении движения.

Перед исправлениями `node --test deploy/tests/devtools.test.mjs` отклонил новый параметр и не нашёл процесс в шаблоне. Затем проверка бюджета выявила пропущенные 10 подключений PostgreSQL. `pnpm test:dev` показал отсутствие баланса в первом HTML. Первая конкурентная выдача не получила квитанции из-за попытки заблокировать и строку пользователя. Блокировка ограничена сеансом, проверка активности пользователя сохранена, права роли не расширялись. Отдельная регрессия воспроизвела ошибку на устаревшем курсоре резервов.

`verifyCredit` подтверждает одну проводку при двух одновременных запросах и повторе после восстановления соединения. В `verifyBots` воспроизведён другой случай: вкладка показывала кнопку повтора, но запись операции уже исчезла. Вместо проверки прежней квитанции новая команда увеличила остаток со 150 000 до 300 000 ₽. Теперь повтор требует сохранённого ключа показанной операции. При его утрате вкладка предлагает проверить выписку, остаток сохраняется. Отмена также не меняет баланс. Только новое явное подтверждение зачисляет следующие 150 000 ₽.

### Воспроизведение

Команды запускались последовательно из корня без подключения к пользовательской БД. Локальные журналы не публикуются.

```sh
unset DATABASE_URL REDIS_URL TF_STACK TF_KIND DOCKER_HOST KUBECONFIG
export NX_NO_CLOUD=true NX_DAEMON=false NX_SKIP_NX_CACHE=true CI=true NEXT_TELEMETRY_DISABLED=1
environment='WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0'
for task in lint format:check typecheck arch:check api:check test k8s:check test:dev test:e2e; do
  node scripts/evidence.mjs "$environment" pnpm "$task"
done
node scripts/evidence.mjs --report arch:check=BASE-01,BASE-06,BASE-07,BASE-08,EV-09,AN-06,SE-05,SE-08 test=LOT-03,DEV-01,BASE-03,SE-06 k8s:check=KUBE-01,KUBE-11 test:dev=UI-03,DEV-01,DEV-02 test:e2e=AUTH-01,AUTH-02,AUTH-04,IDEM-01,LIVE-01,LIVE-02,LIVE-03,UI-01,UI-02,DEV-01,BASE-02,BASE-03,BASE-04,KUBE-03
```

Все девять команд прошли на одном отпечатке. `pnpm arch:check` — 210/210, `pnpm test` — 120/120, `pnpm k8s:check` — 36/36. В `test:dev` (56 с) Nx повторно использовал результаты 14 задач сборки. Все четыре проверки с сервером, PostgreSQL и Chromium выполнялись заново. `test:e2e` (337 с) дал 11 отметок, включая `verifyDevToolsMode`: обычный Compose → режим с ботами → обычный Compose. Панель и процесс исчезли, баланс сохранился.

В предыдущем прогоне команды завершились успешно, но `--report` отклонил KUBE-01: трём тестам Helm не хватало явных отметок `TF-CHECK`. Добавлены отметки после проверок параметра запуска, изоляции ресурсов и бюджета. После этого все девять команд выполнены повторно. В матрицу вошли результаты повторного прогона.

### Стенд

`TF_KIND=allservices pnpm --silent k8s:budget --profile full --observability --devtools` — 7100m CPU, 14 784 из 15 585 МиБ памяти с резервами, 61 440 МиБ диска. До выпуска `TF_KIND=allservices pnpm --silent k8s:status` подтвердил принятую ревизию 5, готовность 18 Pod и привязку девяти томов.

`TF_KIND=allservices NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1 pnpm --silent k8s:deploy --devtools` проверил резервную копию восстановлением во временную БД: схема `0020`, одна операция расчёта, сверка журнала успешна. При обновлении дважды подтверждено состояние `caught_up` поколения `g0001` для аналитики (24 партиции) и поиска (12). После выпуска `TF_KIND=allservices pnpm --silent k8s:status` показал совпадение принятой и наблюдаемой ревизии 7, включённые DevTools, 19/19 готовых Pod, два HPA и прежние девять PVC в состоянии `Bound`.

На `http://127.0.0.1:18093` Chromium прошёл 13 гостевых входов по прямым адресам без ошибок JavaScript. WebSocket управления вернул `FORBIDDEN` без сеанса. Доступны 17 ресурсов JS/CSS текущей версии и все 17 предыдущей с прежним содержимым. Из Windows запросы `/devtools` и `/api/v1/health/ready` вернули HTTP 200. На `allservices` ботов не запускали и пополнений не проводили.

### Свидетельства

TF-RUN | sha256:454612b4fff32834135670e9e1f8c6d80adaa7b1c6d0490cade30935e71f98d9 | pnpm arch:check | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | BASE-01 BASE-06 BASE-07 BASE-08 EV-09 AN-06 SE-05 SE-08 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs.test.mjs#BASE-07: из README доступны путь ставки, full, проверка отказа и измерения","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда","tests/architecture/platform.test.mjs#EV-09: CLI показывает границу утраченной партиции и скрывает посторонний текст","tests/architecture/platform.test.mjs#AN-06: CLI проверяет диагностику Go и скрывает повреждённый ответ","tests/architecture/platform.test.mjs#AN-06: повтор замены после обрыва перезапуска читателя","tests/architecture/platform.test.mjs#SE-05: OpenSearch отклоняет доступный группе ключ узла и символьную ссылку","tests/architecture/platform.test.mjs#SE-05: Compose передаёт клиентам поиска только сертификат CA","tests/architecture/platform.test.mjs#SE-08: отзыв намерения требует своего UUID и доказанного отсутствия эффекта"]
TF-RUN | sha256:454612b4fff32834135670e9e1f8c6d80adaa7b1c6d0490cade30935e71f98d9 | pnpm test | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | LOT-03 DEV-01 BASE-03 SE-06 | ["libs/backend/auction/test/trading.test.cjs#LOT-03: 31, 30, 8 секунд и жёсткая граница","apps/cli/test/devtools.test.cjs#DEV-01: процесс управления доступен только в локальном деморежиме","apps/web/test/session-focus.test.mjs#BASE-03: неизвестный 403 скрывает данные до проверки и отменяет запоздалый ответ","apps/web/test/session-access.test.mjs#BASE-03: отказ операции не сбрасывает другую компанию и не перезагружает вкладку","apps/web/test/marketplace-session.test.mjs#SE-06: фокус и восстановление сети обновляют одну страницу без нового PIT","apps/web/test/marketplace-session.test.mjs#SE-06: 32 каталога обновляют видимые карточки без новых PIT и смены курсора"]
TF-RUN | sha256:454612b4fff32834135670e9e1f8c6d80adaa7b1c6d0490cade30935e71f98d9 | pnpm k8s:check | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | KUBE-01 KUBE-11 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles","deploy/charts/tradeflow/tests/charts.test.mjs#roleAlerts","deploy/tests/devtools.test.mjs#devtoolsFlag","deploy/tests/devtools.test.mjs#devtoolsResources","deploy/tests/devtools.test.mjs#devtoolsBudget","deploy/tests/headlamp.test.mjs#operatorPolicy","deploy/tests/headlamp.test.mjs#staleSession"]
TF-RUN | sha256:454612b4fff32834135670e9e1f8c6d80adaa7b1c6d0490cade30935e71f98d9 | pnpm test:dev | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | UI-03 DEV-01 DEV-02 | ["tests/e2e/dev-ssr.mjs#verifyFirstScreen","tests/e2e/devtools.mjs#verifySkeleton","tests/e2e/devtools.mjs#verifyCredit","tests/e2e/devtools.mjs#verifyBots"]
TF-RUN | sha256:454612b4fff32834135670e9e1f8c6d80adaa7b1c6d0490cade30935e71f98d9 | pnpm test:e2e | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | AUTH-01 AUTH-02 AUTH-04 IDEM-01 LIVE-01 LIVE-02 LIVE-03 UI-01 UI-02 DEV-01 BASE-02 BASE-03 BASE-04 KUBE-03 | ["tests/e2e/session-context.mjs#verifyReportAccess","tests/e2e/session-context.mjs#revokeOnFocus","tests/e2e/session-context.mjs#verifySessionContext","tests/e2e/auction-round.mjs#exercise","tests/e2e/auction-round.mjs#fits","tests/e2e/navigation.mjs#guestNavigation","tests/e2e/organization-context.mjs#verifyOrganizationContext","tests/e2e/devtools.mjs#verifyDevToolsMode","tests/e2e/previous-build.mjs#composeAssets"]

Два запуска `pnpm docs:generate` дали побайтно одинаковую матрицу. `pnpm docs:check` проверил 80 документов и 86 требований. `pnpm format:check` (874 файла) и `git diff --check` прошли.

По реестру подтверждено 16 из 86, включая DEV-01, DEV-02, UI-02, UI-03 и KUBE-01. Авторизованные операции проверены на изолированных стендах разработки и Compose. Полная приёмка платформы, длительные сценарии Kubernetes и нагрузочные профили остаются отдельным этапом. Следующий шаг общей приёмки — `TF_ENVIRONMENT="$environment" pnpm platform:check --through 4.0`.

<a id="r41"></a>
## R41 · 28.12.2026 · Автозапуск Headlamp с DevTools

Основа — `main` на `a993ef7f48f8727700485f2c75b6f57d1961c57f` с локальными изменениями R39 и R40. Отпечаток проверенного дерева: `sha256:ad634599664ff2ae776893820923631dba302b3886206910a02751875b80afb0`. Образы работающего приложения на `allservices` остались от R40. Изменения не публиковались.

### KUBE-11: поведение и регрессии

После приёмки выпуска локального Helm с `--devtools` [команда управления](../deploy/scripts/manage.mjs) запускает [фоновый процесс](../deploy/scripts/headlamp-auto.mjs). Он обслуживает один стенд через закрытый локальный сокет. При остановке, смене выпуска и перезапуске процесс проверяет принадлежность ресурсов. `k8s:headlamp` возвращает путь к файлу действующего сеанса с правами `0600`. При смене сеанса на прежнем порту потребуется повторный вход. Доступ к Secret и `exec` закрыт. Для обычного Helm и Argo CD сохранён разовый запуск. См. [правила](../specs/deployment/rollout.md#headlamp) и [инструкцию оператора](../deploy/README.md#headlamp).

До правки `automaticBudget` и `automaticPort` в `node --test deploy/tests/headlamp.test.mjs` выявили пропуск ресурсов панели в бюджете `--devtools` и отказ при выборе отдельного порта. `automaticOwner` проверяет принадлежность локального канала и занятость порта. `panelEviction` и `panelRecovery` проверяют ограничение диагностических сведений, отказ без готового Pod или HTTP и предел повторов.

На `sha256:07facad97771c39f21a6333dfb464119c4dca579e85c16e1a5f2ff4c0bbbe64c` проверка `automaticSession` оборвалась: при повторном входе Job уже исчезла. На `allservices` статус по файлу сеанса ещё показывал `ready`, хотя Pod был вытеснен. Событие Kubernetes указало на `emptyDir`. Лимит 32 МиБ оказался меньше размера файлов интерфейса закреплённого образа (около 61 МиБ). Теперь для временных файлов доступны 128 МиБ, для Pod с журналами — 160 МиБ локального диска. Перед выдачей пути к токену проверяются Pod и локальный адрес. При потере туннеля или двух последовательных отказах HTTP процесс меняет сеанс. После двух аварийных повторов за пять минут следующий отказ останавливает процесс.

На `sha256:3d663114121eab4a6f62aa8c0ae07cf5d6a4ac16e734a71a83b5a08f56cde32b` после принудительного вытеснения на одноразовом стенде тест требовал ответа локального канала за пять секунд во время пересоздания панели. Проверка упала с `Нет ответа от Headlamp`. Теперь `automaticSession` ждёт состояние `ready` через штатный статус до 120 секунд, затем проверяет замену Pod, удаление прежнего файла и отзыв прежних прав.

На `sha256:ad634599664ff2ae776893820923631dba302b3886206910a02751875b80afb0` первый прогон `k8s:test:headlamp` был остановлен вручную после `automaticSession` во время проверки срока действия токена. Одноразовый кластер удалён штатной командой. Для проверки истечения токена весь сценарий запущен с начала.

### Воспроизведение

Проверки запускались последовательно из корня с блокировкой `artifacts`. Временные файлы доступны только владельцу. Для проверки портов, удаления Pod и аварийного завершения использовались одноразовые стенды.

```sh
unset DATABASE_URL REDIS_URL TF_STACK TF_KIND DOCKER_HOST KUBECONFIG
export NX_NO_CLOUD=true NX_DAEMON=false NX_SKIP_NX_CACHE=true CI=true NEXT_TELEMETRY_DISABLED=1
environment='WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0'
node --test deploy/tests/headlamp.test.mjs deploy/tests/devtools.test.mjs tests/architecture/docs.test.mjs
pnpm --silent k8s:budget --profile core --devtools
pnpm --silent k8s:budget --gitops --headlamp
for task in lint format:check arch:check k8s:check k8s:test:headlamp k8s:test:gitops; do
  node scripts/evidence.mjs "$environment" pnpm "$task"
done
node scripts/evidence.mjs --report arch:check=BASE-01,BASE-06,BASE-07,BASE-08,EV-09,AN-06,SE-05,SE-08 k8s:check=KUBE-01,KUBE-11 k8s:test:headlamp=KUBE-11 k8s:test:gitops=KUBE-09,KUBE-11
```

Все шесть команд прошли на одном отпечатке. `arch:check` — 210 тестов, `k8s:check` — 41. На одноразовых кластерах `k8s:test:headlamp` занял 2565 с, `k8s:test:gitops` — 1615 с. Подтверждены автоматический сеанс, восстановление после сбоя, истечение токена, доступ через SSH, работа панели с Argo CD, откат и возобновление операции. Пропусков и результатов из кеша в этих прогонах нет. После завершения остался только приостановленный `allservices`, без файлов сеансов, сокетов и слушающих портов панели.

Вызов `pnpm exec` из временной копии со ссылкой на общие зависимости изменил служебные файлы `node_modules`. После проверок в корне выполнена `CI=true pnpm install --frozen-lockfile --offline`. Хеш `pnpm-lock.yaml` сохранился; разрешение пакетов, исполняемые файлы и состояние рабочего пространства проверены отдельно. Временные копии далее используют готовые исполняемые файлы без `pnpm exec`.

### Работающий стенд

`TF_KIND=allservices pnpm --silent k8s:budget --profile full --observability --devtools` учёл панель один раз: 7200m CPU, 14 912 МиБ памяти из 15 585 МиБ с резервами и 62 112 МиБ диска. На стенде с уже включёнными DevTools использованы `TF_KIND=allservices pnpm --silent k8s:status` и `TF_KIND=allservices pnpm --silent k8s:headlamp`. Для замены процесса после исправления временного каталога выполнена `TF_KIND=allservices pnpm --silent k8s:headlamp --stop`, затем повторно `TF_KIND=allservices pnpm --silent k8s:headlamp`.

Панель на `http://127.0.0.1:4466` прошла реальную смену сеанса без команды оператора. В 11:29:49.934 UTC исчезли файлы прежнего сеанса, в 11:30:23.275 появились новые с правами `0600`: интервал между парами файлов — 33,341 с. Порт и адрес приложения сохранились. В первой проверке после смены сеанса WSL не смог запустить `curl.exe` через `vsock`. В 11:33 повторные GET из WSL и Windows вернули 200 для панели и `http://127.0.0.1:18093/api/v1/health/ready`. `k8s:status` подтвердил другой Pod панели, 20 из 20 готовых Pod, тот же выпуск Helm 7 и прежние девять подключённых томов. Проверка не читала содержимое токенов пользователя.

После проверки выполнена `TF_KIND=allservices pnpm --silent k8s:down`. Статус подтвердил паузу: Pod приложения и сеансов Headlamp нет, девять PVC остались подключены. По решению владельца удалены ранее остановленные одноразовый стенд `gate40` (`TF_KIND=gate40 pnpm --silent k8s:down --disposable`) и старый проект Compose (`docker compose -p infra --env-file /dev/null -f infra/docker-compose.yml --profile tools down --volumes --timeout 30`). Проверена принадлежность контейнеров и томов. Остальные проекты не затрагивались.

### Свидетельства

TF-RUN | sha256:07facad97771c39f21a6333dfb464119c4dca579e85c16e1a5f2ff4c0bbbe64c | pnpm k8s:test:headlamp | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | fail | KUBE-11
TF-RUN | sha256:3d663114121eab4a6f62aa8c0ae07cf5d6a4ac16e734a71a83b5a08f56cde32b | pnpm k8s:test:headlamp | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | fail | KUBE-11
TF-RUN | sha256:ad634599664ff2ae776893820923631dba302b3886206910a02751875b80afb0 | pnpm k8s:test:headlamp | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | fail | KUBE-11
TF-RUN | sha256:ad634599664ff2ae776893820923631dba302b3886206910a02751875b80afb0 | pnpm arch:check | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | BASE-01 BASE-06 BASE-07 BASE-08 EV-09 AN-06 SE-05 SE-08 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs.test.mjs#BASE-07: из README доступны путь ставки, full, проверка отказа и измерения","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда","tests/architecture/platform.test.mjs#EV-09: CLI показывает границу утраченной партиции и скрывает посторонний текст","tests/architecture/platform.test.mjs#AN-06: CLI проверяет диагностику Go и скрывает повреждённый ответ","tests/architecture/platform.test.mjs#AN-06: повтор замены после обрыва перезапуска читателя","tests/architecture/platform.test.mjs#SE-05: OpenSearch отклоняет доступный группе ключ узла и символьную ссылку","tests/architecture/platform.test.mjs#SE-05: Compose передаёт клиентам поиска только сертификат CA","tests/architecture/platform.test.mjs#SE-08: отзыв намерения требует своего UUID и доказанного отсутствия эффекта"]
TF-RUN | sha256:ad634599664ff2ae776893820923631dba302b3886206910a02751875b80afb0 | pnpm k8s:check | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | KUBE-01 KUBE-11 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles","deploy/charts/tradeflow/tests/charts.test.mjs#roleAlerts","deploy/tests/devtools.test.mjs#devtoolsFlag","deploy/tests/devtools.test.mjs#devtoolsResources","deploy/tests/devtools.test.mjs#devtoolsBudget","deploy/tests/headlamp.test.mjs#operatorPolicy","deploy/tests/headlamp.test.mjs#staleSession","deploy/tests/headlamp.test.mjs#automaticBudget","deploy/tests/headlamp.test.mjs#automaticPort","deploy/tests/headlamp.test.mjs#automaticOwner","deploy/tests/headlamp.test.mjs#panelEviction","deploy/tests/headlamp.test.mjs#panelRecovery"]
TF-RUN | sha256:ad634599664ff2ae776893820923631dba302b3886206910a02751875b80afb0 | pnpm k8s:test:headlamp | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | KUBE-11 | ["deploy/tests/headlamp.mjs#automaticSession","deploy/tests/headlamp.mjs#crash","deploy/tests/headlamp.mjs#headlampSession"]
TF-RUN | sha256:ad634599664ff2ae776893820923631dba302b3886206910a02751875b80afb0 | pnpm k8s:test:gitops | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | KUBE-09 KUBE-11 | ["deploy/tests/gitops.mjs#gitopsRound","deploy/tests/gitops.mjs#resumeOperation","deploy/tests/gitops.mjs#failedRelease","deploy/tests/headlamp.mjs#argoHeadlamp"]

На текущем отпечатке полностью подтверждено 6 из 86 критериев. Остальные проверки прежних версий сохранены в истории. Полную приёмку и нагрузочные профили не запускали. Следующий шаг общей приёмки — `TF_ENVIRONMENT="$environment" pnpm platform:check --through 4.0` по [плану](TESTING.md).

<a id="r42"></a>
## R42 · 28.12.2026 · Конкуренция в учебных торгах

Основа — `main` на `a993ef7f48f8727700485f2c75b6f57d1961c57f` и рабочее дерево R39–R41. Отпечаток R42 и R43: `sha256:593bc21bc5be30cc1e43bda0bedb4ceaeffb2349dca3ec6ca878cf31e9ee5279`. Изменения остались локальными.

### DEV-02: запуск и причины отказов

Раньше три бота начинали с одинаковой суммы, первая публикация каждый раз стоила 5 700 ₽. При выборе пропускались все лоты с шестью ставками, включая ставки людей. Исключение при попытке ставки на лот компании прекращало весь цикл до торгов между ботами. `node --test apps/cli/test/bots.test.cjs` на прежней реализации воспроизвёл остановку при `InsufficientFunds`; исходная ошибка на пользовательском стенде не сохранялась.

[Настройки](../apps/cli/src/devtools/settings.ts) задают состав от 1 до 100 участников и две отдельные частоты для группы. [Планировщик](../apps/cli/src/devtools/simulation.ts) распределяет попытки по выбранной доле, проверяет сеанс и не накапливает команды за время простоя. Приоритет 0 % выбирает только лоты ботов, 100 % — лоты компании. Промежуточные значения позволяют переключаться между группами. При подготовке команды боты получают разные бюджеты через учебную проводку. Повторное использование той же команды ботов в процессе не создаёт новых выдач на её кошельки.

[Выбор покупателя](../apps/cli/src/devtools/trading.ts) использует снимок до 50 лотов и доступные остатки группы. Учитываются категории, бюджет и текущий лидер. Пропускаются неприменимые предложения, в том числе превышающие лимит. Цену, время и резерв повторно проверяет обычный `PlaceBidHandler`. В лимит на лот попадают только принятые ставки ботов этого запуска. Ожидаемые отказы видны в [журнале](../apps/web/src/views/devtools/ui/bot-activity.tsx), при непредвиденном отказе работа прекращается с указанием этапа. Имена покупателей, их остатки и тексты исключений закрыты.

В Chromium на имитаторе API проверены ширины 320, 390 и 1280 пикселей, выбор профиля, раскрытие диапазонов, ошибочная цена, запуск и возврат к последним настройкам. В 12 состояниях не было горизонтальной прокрутки и ошибок страницы.

В двух изолированных проверках (`pnpm test:dev`, `pnpm test:e2e`) [сценарий](../tests/e2e/bot-scenarios.mjs) сначала запускал одного бота, затем 100. Единственный участник не торговался сам с собой. В каждом прогоне группа опубликовала два лота с разными ценами в пределах 1 000,01–5 000,99 ₽. Она сделала две ставки на лот компании, опубликованный после запуска, и четыре на лоты ботов. Участники перебивали друг друга. При интервалах в одну и пять секунд проверено время между ставками и публикациями группы. Лот за 50 000 000,01 ₽ остался без ставок с указанием причины в журнале. Торги продолжились.

Проверены раздельные режимы публикаций и ставок, ограничения настроек, отсутствие пополнения кошелька владельца при запуске ботов, последние 20 событий без идентификаторов участников, изоляция компаний, остановка и выход из учётной записи. Пополнение владельцем проверено отдельно по DEV-01 на одноразовых данных.

<a id="r43"></a>
## R43 · 28.12.2026 · Имя стенда TradeFlow и окончательное удаление

### KUBE-01: владелец и срок жизни стенда

В `node --test deploy/tests/stand.test.mjs` до изменений отсутствовали читаемое имя по умолчанию, отдельное подтверждение и проверка содержимого перед удалением. [Создание](../deploy/scripts/cluster.mjs) использует `tradeflow-control-plane` для стенда по умолчанию и `tradeflow-<имя>-control-plane` для дополнительного. У прежних стендов остались собственные имена и ключи. Уникальный ID каждого экземпляра связывает namespace, артефакты, теги образов и подтверждение удаления. Повторное создание с тем же именем не возвращает прежние полномочия.

Обычная пауза сохраняет данные. `k8s:destroy` требует явно выбрать стенд и подтвердить ID из `k8s:status` после паузы. [Проверки](../deploy/scripts/retirement.mjs) сверяют два выпуска Helm, состояние приложений и хранилищ, список namespace и соответствие PVC и PV по UID. Проверки имени узла, его ID, закрытой конфигурации и UID namespace выполняются и для прежних стендов. `k8s:down --disposable` по-прежнему применим только к одноразовому стенду.

В `unusedClaims` воспроизведён отказ удаления чистого стенда: до первого потребителя `WaitForFirstConsumer` оставляет заявку без PV. Допустимы только `backups` до первой проверенной копии и `event-archives` профиля `events` с подтверждённым владельцем Helm, без выбранного узла и признаков привязки. Каждый существующий PV требует своей пары. Заявка базы в `Pending`, посторонний PV или изменение UID останавливают удаление.

В `volumeIdentity` прежний `k8s:status` возвращал только имя заявки и фазу. При замене заявки одноимённой эти поля совпадают. Теперь можно сравнить `uid` и `volumeName` до и после обновления, а у заявки без тома поле `volumeName` отсутствует.

### Проверки R42 и R43

```sh
unset TF_STACK TF_KIND DOCKER_HOST KUBECONFIG DATABASE_URL REDIS_URL
export NX_NO_CLOUD=true NX_DAEMON=false NX_SKIP_NX_CACHE=true CI=true NEXT_TELEMETRY_DISABLED=1
environment='WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0'
for task in lint format:check typecheck arch:check api:check test k8s:check test:dev test:e2e k8s:test:headlamp k8s:test:gitops; do
  node scripts/evidence.mjs "$environment" pnpm "$task"
done
node scripts/evidence.mjs --report arch:check=BASE-01,BASE-06,BASE-07,BASE-08,EV-09,AN-06,SE-05,SE-08 test=LOT-03,DEV-01,DEV-02,BASE-03,SE-06 k8s:check=KUBE-01,KUBE-11 test:dev=UI-03,DEV-01,DEV-02 test:e2e=AUTH-01,AUTH-02,AUTH-04,IDEM-01,LIVE-01,LIVE-02,LIVE-03,UI-01,UI-02,DEV-01,DEV-02,BASE-02,BASE-03,BASE-04,KUBE-03 k8s:test:headlamp=KUBE-11 k8s:test:gitops=KUBE-09,KUBE-11
```

Все 11 команд завершились успешно. В `arch:check` прошли 210 тестов, в `test` — 125, в `k8s:check` — 46. В `test:dev` Nx взял из локального кеша результаты восьми сборок зависимостей. Оба сценария с браузером выполнены заново. После изменения имени кластера повторно прошли `k8s:test:headlamp` (2 562 с) и `k8s:test:gitops` (1 546 с) на отдельных стендах. Среди подтверждённых критериев — UI-02, UI-03, DEV-01, DEV-02, KUBE-01, KUBE-09 и KUBE-11.

### Возобновление и выпуск с сохранением данных

```sh
TF_KIND=allservices pnpm --silent k8s:status
TF_KIND=allservices pnpm --silent k8s:up --profile full --observability --devtools --port 18093
TF_KIND=allservices pnpm --silent k8s:status
TF_KIND=allservices pnpm --silent k8s:deploy --devtools
TF_KIND=allservices pnpm --silent k8s:status
```

У прежнего экземпляра `tf-72702000aff0782d` принятая ревизия 7 была на паузе (Helm 8). После возобновления на ревизии 10 и после обновления до 12 готовы 20 из 20 Pod без перезапусков, работают два HPA, DevTools и Headlamp. Сверены ID узла, его том Docker и девять пар UID заявки и имени PV до возобновления, после выпуска и при последующей паузе.

При обновлении восстановлена проверочная копия схемы `0020`, сверены проводки: два расчёта, незавершённых нет. Для поколения `g0001` до и после переключения получен `caught_up` по 24 разделам аналитики и 12 разделам поиска. Из 17 файлов клиентского приложения в новом выпуске сменились два. Все 17 прежних файлов остались доступны с исходным содержимым.

На обновлённом стенде в Chromium проверены 13 прямых входов и гостевые переходы. Для анонимного клиента DevTools вернул `FORBIDDEN`, запрос списка торгов — HTTP 401, внешняя метрика — HTTP 404. Ботов и пополнение на `allservices` не запускали.

```sh
TF_KIND=allservices pnpm --silent k8s:down
TF_KIND=allservices pnpm --silent k8s:status
TF_KIND=allservices pnpm --silent k8s:destroy --confirm tf-72702000aff0782d
```

После паузы (Helm 13) проверены отсутствие Pod приложения и хранилищ, остановка Headlamp и совпадение `destroyId`. По запросу владельца удалены старый стенд и данные, включая локальную резервную копию. Подтверждено отсутствие прежнего контейнера, его тома `/var` и закрытого каталога стенда.

### Чистый запуск и удаление проверочных ресурсов

```sh
unset TF_KIND
pnpm --silent k8s:up --profile full --observability --devtools --port 18093
pnpm --silent k8s:status
```

Чистый запуск создал `tradeflow-control-plane` с новым ID `tf-8932b10cd6c22a2c` и отдельным томом Docker. На ревизии 3 готовы все 20 Pod, включая Headlamp. У восьми из девяти PVC были свои PV. Заявка `backups` оставалась в `Pending` до первого использования. В Chromium повторены 13 прямых входов и гостевые переходы без ошибок. Анонимное подключение к DevTools отклонено.

Только на новом стенде через обычный API созданы две компании с нулевыми балансами и черновик продавца на 240 секунд. В Chromium выполнен [verifyBots](../tests/e2e/devtools.mjs) через Traefik. При проверке 100 участников опубликованы два лота, приняты две ставки на лот продавца и четыре на лоты ботов. К концу всех запусков на лоте продавца было три ставки от трёх разных покупателей. Стартовая цена — 14 500 ₽, шаг — 250 ₽. После остановки ботов штатный worker завершил торги по времени сервера: `SOLD` за 16 500 ₽. Продавец получил одно зачисление `SETTLE` на эту сумму. Идентификатор проводки совпал со сделкой, баланс вырос ровно на цену продажи, резерва у продавца нет.

```sh
TF_KIND=tradeflow pnpm --silent k8s:smoke
TF_KIND=tradeflow pnpm --silent k8s:down
TF_KIND=tradeflow pnpm --silent k8s:status
TF_KIND=tradeflow pnpm --silent k8s:destroy --confirm tf-72702000aff0782d
TF_KIND=tradeflow pnpm --silent k8s:status
TF_KIND=tradeflow pnpm --silent k8s:destroy --confirm tf-8932b10cd6c22a2c
```

После симуляции `k8s:smoke` подтвердил сверку проводок и поиск через OpenSearch. В этом прогоне уведомление пришло за 27 мс, каталог обновился за 1 148 мс, история — за 1 851 мс. После паузы (ревизия 4) Pod приложения и хранилищ отсутствовали, Headlamp остановился. Первая команда удаления с ID старого стенда ожидаемо завершилась ошибкой `Неверный ID экземпляра`. После отказа повторно сверены узел, все девять заявок и восемь привязок. С текущим `destroyId` удаление прошло.

У обоих экземпляров подтверждено удаление контейнера, его тома и закрытого каталога. В Docker нет контейнеров TradeFlow, к общей сети `kind` никто не подключён. В WSL порты 18093 и 4466 свободны. Образы, общую сеть и восемь анонимных томов без подтверждённой принадлежности TradeFlow сохранили.

Матрица: `pnpm docs:generate` дважды с проверкой `sha256sum docs/TRACEABILITY.md`, затем `pnpm docs:check` и `git diff --check`.

### Свидетельства

TF-RUN | sha256:593bc21bc5be30cc1e43bda0bedb4ceaeffb2349dca3ec6ca878cf31e9ee5279 | pnpm arch:check | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | BASE-01 BASE-06 BASE-07 BASE-08 EV-09 AN-06 SE-05 SE-08 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs.test.mjs#BASE-07: из README доступны путь ставки, full, проверка отказа и измерения","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда","tests/architecture/platform.test.mjs#EV-09: CLI показывает границу утраченной партиции и скрывает посторонний текст","tests/architecture/platform.test.mjs#AN-06: CLI проверяет диагностику Go и скрывает повреждённый ответ","tests/architecture/platform.test.mjs#AN-06: повтор замены после обрыва перезапуска читателя","tests/architecture/platform.test.mjs#SE-05: OpenSearch отклоняет доступный группе ключ узла и символьную ссылку","tests/architecture/platform.test.mjs#SE-05: Compose передаёт клиентам поиска только сертификат CA","tests/architecture/platform.test.mjs#SE-08: отзыв намерения требует своего UUID и доказанного отсутствия эффекта"]
TF-RUN | sha256:593bc21bc5be30cc1e43bda0bedb4ceaeffb2349dca3ec6ca878cf31e9ee5279 | pnpm test | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | LOT-03 DEV-01 DEV-02 BASE-03 SE-06 | ["libs/backend/auction/test/trading.test.cjs#LOT-03: 31, 30, 8 секунд и жёсткая граница","apps/cli/test/devtools.test.cjs#DEV-01: процесс управления доступен только в локальном деморежиме","apps/cli/test/bots.test.cjs#DEV-02: ожидаемый отказ ставки не прерывает торги","apps/cli/test/bots.test.cjs#DEV-02: дорогие лоты, собственная компания и лидер не блокируют встречные ставки","apps/cli/test/bots.test.cjs#DEV-02: чередование целей, лимит группы и разнообразие публикаций","apps/cli/test/bots.test.cjs#DEV-02: настройки ограничивают нагрузку группы и суммы до запуска","apps/cli/test/bots.test.cjs#DEV-02: один запуск на стенд и остановка до первого действия","apps/web/test/session-focus.test.mjs#BASE-03: неизвестный 403 скрывает данные до проверки и отменяет запоздалый ответ","apps/web/test/session-access.test.mjs#BASE-03: отказ операции не сбрасывает другую компанию и не перезагружает вкладку","apps/web/test/marketplace-session.test.mjs#SE-06: фокус и восстановление сети обновляют одну страницу без нового PIT","apps/web/test/marketplace-session.test.mjs#SE-06: 32 каталога обновляют видимые карточки без новых PIT и смены курсора"]
TF-RUN | sha256:593bc21bc5be30cc1e43bda0bedb4ceaeffb2349dca3ec6ca878cf31e9ee5279 | pnpm k8s:check | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | KUBE-01 KUBE-11 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles","deploy/charts/tradeflow/tests/charts.test.mjs#roleAlerts","deploy/tests/devtools.test.mjs#devtoolsFlag","deploy/tests/devtools.test.mjs#devtoolsResources","deploy/tests/devtools.test.mjs#devtoolsBudget","deploy/tests/stand.test.mjs#standNames","deploy/tests/stand.test.mjs#destroyCommand","deploy/tests/stand.test.mjs#destroyGuards","deploy/tests/stand.test.mjs#unusedClaims","deploy/tests/stand.test.mjs#volumeIdentity","deploy/tests/headlamp.test.mjs#operatorPolicy","deploy/tests/headlamp.test.mjs#staleSession","deploy/tests/headlamp.test.mjs#automaticBudget","deploy/tests/headlamp.test.mjs#automaticPort","deploy/tests/headlamp.test.mjs#automaticOwner","deploy/tests/headlamp.test.mjs#panelEviction","deploy/tests/headlamp.test.mjs#panelRecovery"]
TF-RUN | sha256:593bc21bc5be30cc1e43bda0bedb4ceaeffb2349dca3ec6ca878cf31e9ee5279 | pnpm test:dev | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | UI-03 DEV-01 DEV-02 | ["tests/e2e/dev-ssr.mjs#verifyFirstScreen","tests/e2e/devtools.mjs#verifySkeleton","tests/e2e/devtools.mjs#verifyCredit","tests/e2e/devtools.mjs#verifyBots","tests/e2e/bot-scenarios.mjs#botScenarios"]
TF-RUN | sha256:593bc21bc5be30cc1e43bda0bedb4ceaeffb2349dca3ec6ca878cf31e9ee5279 | pnpm test:e2e | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | AUTH-01 AUTH-02 AUTH-04 IDEM-01 LIVE-01 LIVE-02 LIVE-03 UI-01 UI-02 DEV-01 DEV-02 BASE-02 BASE-03 BASE-04 KUBE-03 | ["tests/e2e/session-context.mjs#verifyReportAccess","tests/e2e/session-context.mjs#revokeOnFocus","tests/e2e/session-context.mjs#verifySessionContext","tests/e2e/auction-round.mjs#exercise","tests/e2e/auction-round.mjs#fits","tests/e2e/navigation.mjs#guestNavigation","tests/e2e/organization-context.mjs#verifyOrganizationContext","tests/e2e/devtools.mjs#verifyDevToolsMode","tests/e2e/bot-scenarios.mjs#botScenarios","tests/e2e/previous-build.mjs#composeAssets"]
TF-RUN | sha256:593bc21bc5be30cc1e43bda0bedb4ceaeffb2349dca3ec6ca878cf31e9ee5279 | pnpm k8s:test:headlamp | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | KUBE-11 | ["deploy/tests/headlamp.mjs#automaticSession","deploy/tests/headlamp.mjs#crash","deploy/tests/headlamp.mjs#headlampSession"]
TF-RUN | sha256:593bc21bc5be30cc1e43bda0bedb4ceaeffb2349dca3ec6ca878cf31e9ee5279 | pnpm k8s:test:gitops | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | KUBE-09 KUBE-11 | ["deploy/tests/gitops.mjs#gitopsRound","deploy/tests/gitops.mjs#resumeOperation","deploy/tests/gitops.mjs#failedRelease","deploy/tests/headlamp.mjs#argoHeadlamp"]

На этом отпечатке полностью подтверждено 18 из 86 критериев. Полная приёмка и нагрузочные профили не запускались. Следующий шаг общей приёмки — `TF_ENVIRONMENT="$environment" pnpm platform:check --through 4.0` по [плану](TESTING.md).

<a id="r44"></a>
## R44 · 28.12.2026 · Удаление образов Docker при окончательном удалении стенда

Основа — `main` на `a993ef7f48f8727700485f2c75b6f57d1961c57f` с локальными изменениями R39–R43. Отпечаток: `sha256:2f61eaf158b0fe77a0c1a3428ae329af6e8a22b4e2d16f4b93257f6d7bbcb9fe`.

### KUBE-01: принадлежность образов

У каждого выпуска свой тег. Раньше после удаления узла kind образы всех выпусков оставались в Docker. Теперь [сборка](../deploy/scripts/images.mjs) постоянного локального стенда Helm помечает каждый образ UID его namespace и полным именем с тегом. Для текущего и предыдущего выпусков дополнительно сверяется сохранённый ID образа. У старых сборок без метки принадлежность можно подтвердить только по этим двум выпускам.

[Команда управления](../deploy/scripts/manage.mjs) проверяет образы после удаления узла. Она сохраняет образы с неподтверждённым владельцем, дополнительными ссылками или зависимыми контейнерами, в том числе остановленными. Остальные удаляет по полному ID через `docker image rm --no-prune` без принуждения. Ошибки Docker учитываются отдельно, проверка других образов продолжается, код выхода при ошибке ненулевой. Пауза, удаление одноразового стенда и хранение выпусков работающего стенда не изменились. См. [инструкцию оператора](../deploy/README.md#destroy).

### Разовая очистка локального Docker

По снимку `docker image ls --all --no-trunc` и проверкам `docker image inspect` и `docker container inspect` удалены 119 неиспользуемых образов: 111 от 19 выпусков kind, семь от Compose и один без тега. Для старых сборок проверены метки Compose и содержимое архивов `docker image save`. В образе без тега все четыре исполняемых файла содержали пути команд `tradeflow.local/analytics`. Перед удалением повторно сверены полные ID, ссылки и отсутствие зависимых контейнеров. Остальные 29 образов, контейнер другого проекта, восемь томов и сети совпали с исходным снимком. Очистка общего кеша не запускалась.

### Проверки

До реализации все три сценария `node --test deploy/tests/image-retirement.test.mjs` выявили отсутствие `retireImages`. Дополнительный случай `protectedImages` воспроизвёл ошибочное разрешение удаления, когда вместо массива тегов пришёл объект с полем `length`. После исправления `node --test deploy/tests/image-retirement.test.mjs deploy/tests/stand.test.mjs` прошёл все восемь проверок.

```sh
environment='WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB'
node scripts/evidence.mjs "$environment" pnpm lint
node scripts/evidence.mjs "$environment" pnpm format:check
node scripts/evidence.mjs "$environment" pnpm k8s:check
node scripts/evidence.mjs --report k8s:check=KUBE-01
```

Все три команды завершились с кодом 0. Проверено оформление 886 файлов, прошли 49 проверок Kubernetes без пропусков.

### Проверка трёх выпусков на локальном Helm

Ниже команды проверочного запуска. ID в последней команде относился только к этому экземпляру. Между операциями выполнялся `pnpm --silent k8s:status`.

```sh
unset DOCKER_HOST DOCKER_CONTEXT KUBECONFIG TF_STACK DATABASE_URL REDIS_URL
export TMPDIR=/tmp/opencode NX_NO_CLOUD=true NEXT_TELEMETRY_DISABLED=1
export TF_KIND=images44edc0c26a
pnpm --silent k8s:up --profile core --port 18144
pnpm --silent k8s:deploy
pnpm --silent k8s:deploy
pnpm --silent k8s:down
pnpm --silent k8s:destroy --confirm tf-0000000000000000
pnpm --silent k8s:destroy --confirm tf-25dc18fa95cfbd60
```

На ревизиях Helm 1, 3 и 5 было соответственно 4, 8 и 12 разных образов. Проверены метки всех сборок и ID двух последних выпусков. После паузы на ревизии 6 осталось ноль Pod, сохранились UID трёх PVC и все 12 образов. Команда с неверным ID вернула `Неверный ID экземпляра` и сохранила все 12 образов. При верном ID удалены узел, его том и закрытый каталог. Результат: `Образы tf-25dc18fa95cfbd60: удалено 12, сохранено 0, ошибок 0`. Первый выпуск к этому моменту подтверждался только метками. Порт 18144 освободился. Повторная сверка Docker подтвердила сохранность остальных 29 образов, контейнера, томов и сетей.

TF-RUN | sha256:2f61eaf158b0fe77a0c1a3428ae329af6e8a22b4e2d16f4b93257f6d7bbcb9fe | pnpm k8s:check | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB | pass | KUBE-01 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles","deploy/charts/tradeflow/tests/charts.test.mjs#roleAlerts","deploy/tests/devtools.test.mjs#devtoolsFlag","deploy/tests/devtools.test.mjs#devtoolsResources","deploy/tests/devtools.test.mjs#devtoolsBudget","deploy/tests/stand.test.mjs#standNames","deploy/tests/stand.test.mjs#destroyCommand","deploy/tests/stand.test.mjs#destroyGuards","deploy/tests/stand.test.mjs#unusedClaims","deploy/tests/stand.test.mjs#volumeIdentity","deploy/tests/image-retirement.test.mjs#ownedImages","deploy/tests/image-retirement.test.mjs#protectedImages","deploy/tests/image-retirement.test.mjs#cleanupErrors"]

На этом отпечатке проверен KUBE-01. Полная приёмка и нагрузочные профили не запускались. Следующий шаг общей приёмки — `TF_ENVIRONMENT="$environment" pnpm platform:check --through 4.0` по [плану](TESTING.md).

<a id="r45"></a>
## R45 · 28.12.2026 · Вход после пересоздания прокси в проверке DevTools

На `eb5b7d676271c553c97763d42952b6864ae313b8` [проверка PR № 3](https://github.com/97Dmitry/trade-flow/actions/runs/52348165740/job/161908586984) остановилась в `pnpm test:e2e` с `UND_ERR_SOCKET` после переключения Compose на DevTools. DEV-01 завершился ошибкой до запуска ботов DEV-02. В локальном воспроизведении с двумя последовательными HTTP-серверами на одном порту прежний сервер закрывал соединения во время синхронной смены прокси. Новый сервер не получал запрос входа.

В [браузерном сценарии](../tests/e2e/devtools.mjs) запросы входа, API и проверки отключённой панели теперь передают `Connection: close`. При повторе воспроизведения новый сервер получил ровно один `POST`. Повторных отправок и задержек в тесте нет. Код приложения не менялся. Отпечаток с локальной правкой: `sha256:be6cfe112afae9533dcec9770a48166ce6f1a5dc7cbed1c1e4ab67184e316a1a`.

```sh
unset DATABASE_URL REDIS_URL TF_STACK TF_KIND DOCKER_HOST KUBECONFIG
export TMPDIR=/tmp/opencode NX_NO_CLOUD=true NX_DAEMON=false NX_SKIP_NX_CACHE=true CI=true NEXT_TELEMETRY_DISABLED=1
environment='WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0'
for task in lint format:check test test:dev test:e2e; do
  node scripts/evidence.mjs "$environment" pnpm "$task"
done
node scripts/evidence.mjs --report test=DEV-01,DEV-02 test:dev=DEV-01,DEV-02 test:e2e=DEV-01,DEV-02
```

Все пять команд прошли. Модульные тесты: 125 из 125, без пропусков. В `test:dev` Nx использовал кеш для 14 задач сборки. Оба браузерных сценария выполнились заново: после запуска с одним и со ста ботами каждый зафиксировал два лота и две ставки на лот компании. В режиме разработки боты сделали четыре ставки друг на друга, в Compose — три. В Compose проверены включение и повторное отключение панели.

```text
TF-RUN | sha256:2f61eaf158b0fe77a0c1a3428ae329af6e8a22b4e2d16f4b93257f6d7bbcb9fe | pnpm test:e2e | linux/x64 Node v26.13.1 GitHub Actions ubuntu-24.04 /usr/bin/google-chrome run 52348165740 | fail | DEV-01
TF-RUN | sha256:2f61eaf158b0fe77a0c1a3428ae329af6e8a22b4e2d16f4b93257f6d7bbcb9fe | pnpm test:e2e | linux/x64 Node v26.13.1 GitHub Actions ubuntu-24.04 /usr/bin/google-chrome run 52348165740 | blocked | DEV-02
TF-RUN | sha256:be6cfe112afae9533dcec9770a48166ce6f1a5dc7cbed1c1e4ab67184e316a1a | pnpm test | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | DEV-01 DEV-02 | ["apps/cli/test/devtools.test.cjs#DEV-01: процесс управления доступен только в локальном деморежиме","apps/cli/test/bots.test.cjs#DEV-02: ожидаемый отказ ставки не прерывает торги","apps/cli/test/bots.test.cjs#DEV-02: дорогие лоты, собственная компания и лидер не блокируют встречные ставки","apps/cli/test/bots.test.cjs#DEV-02: чередование целей, лимит группы и разнообразие публикаций","apps/cli/test/bots.test.cjs#DEV-02: настройки ограничивают нагрузку группы и суммы до запуска","apps/cli/test/bots.test.cjs#DEV-02: один запуск на стенд и остановка до первого действия"]
TF-RUN | sha256:be6cfe112afae9533dcec9770a48166ce6f1a5dc7cbed1c1e4ab67184e316a1a | pnpm test:dev | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | DEV-01 DEV-02 | ["tests/e2e/devtools.mjs#verifyCredit","tests/e2e/devtools.mjs#verifyBots","tests/e2e/bot-scenarios.mjs#botScenarios"]
TF-RUN | sha256:be6cfe112afae9533dcec9770a48166ce6f1a5dc7cbed1c1e4ab67184e316a1a | pnpm test:e2e | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | DEV-01 DEV-02 | ["tests/e2e/devtools.mjs#verifyDevToolsMode","tests/e2e/bot-scenarios.mjs#botScenarios"]
```

Подтверждены DEV-01 и DEV-02. Следующий шаг — повторная проверка PR в GitHub Actions. Полная приёмка `TF_ENVIRONMENT="$environment" pnpm platform:check --through 4.0` и [нагрузочные профили](TESTING.md) не запускались.

<a id="r46"></a>
## R46 · 29.12.2026 · Минутная квота в проверке аналитики

На `3fe7c60e31b4e1b6b90045c20fb969c3f5ef15e4` проверка DevTools прошла. В [задании аналитики PR № 3](https://github.com/97Dmitry/trade-flow/actions/runs/52353540208/job/161927044300) `integrity` получил `429` при запросе `/analytics/activity`. В изолированном прогоне `node tests/support/isolated-runner.cjs --analytics-http` счётчик на входе в ограничитель за 41 секунду зафиксировал 125 обращений одной компании. Браузер отменил 32 запроса уже после учёта квоты. Если все вызовы попадали в одну календарную минуту, тест превышал лимит 120.

В [процессе интеграционного теста](../tests/integration/analytics/http.test.cjs) для общих сценариев API, SSR и Chromium задано `ANALYTICS_LIMIT=200`. Ограничитель включён, рабочий лимит приложения остался прежним. Отпечаток с локальной правкой: `sha256:f19d7f97ea7407f6261de546fdf04c35120824cde49fb4fc9becf130c65392b2`.

```sh
unset DATABASE_URL REDIS_URL TF_STACK TF_KIND DOCKER_HOST KUBECONFIG
export TMPDIR=/tmp/opencode NX_NO_CLOUD=true NX_DAEMON=false NX_SKIP_NX_CACHE=true CI=true NEXT_TELEMETRY_DISABLED=1
environment='WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0'
for task in lint format:check arch:check test:go:race test:analytics smoke:analytics; do
  node scripts/evidence.mjs "$environment" pnpm "$task"
done
node scripts/evidence.mjs --report test:analytics=AN-01,AN-02,AN-03,AN-04,AN-05,AN-06,AN-07,AN-08 test:go:race=AN-02,AN-03,AN-05 arch:check=AN-06
```

Прошли все шесть команд, в том числе 210 архитектурных тестов. При запуске Go с `-race` четыре командных пакета не содержали тестов, `TestRevisionBarrier` и `TestInterrupt` требовали изолированного окружения и были пропущены. Их запускают отдельно в интеграционных сценариях. В `test:analytics` прошли проверки браузера, целостности и восстановления. В `smoke:analytics` сверка проводок вернула `ok`.

```text
TF-RUN | sha256:be6cfe112afae9533dcec9770a48166ce6f1a5dc7cbed1c1e4ab67184e316a1a | pnpm test:analytics | linux/x64 Node v26.13.1 GitHub Actions ubuntu-24.04 /usr/bin/google-chrome run 52353540208 | fail | AN-03 AN-04 AN-07
TF-RUN | sha256:f19d7f97ea7407f6261de546fdf04c35120824cde49fb4fc9becf130c65392b2 | pnpm test:analytics | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | AN-01 AN-02 AN-03 AN-04 AN-05 AN-06 AN-07 AN-08 | ["tests/integration/analytics/analytics.test.cjs#golden","tests/integration/analytics/analytics.test.cjs#restart","tests/integration/analytics/analytics.test.cjs#incident","tests/integration/analytics/analytics.test.cjs#conflicts","tests/integration/analytics/http.test.cjs#scoped","tests/integration/analytics/http.test.cjs#integrity","tests/integration/analytics/analytics.test.cjs#reorder","tests/integration/analytics/http.test.cjs#reports","tests/integration/analytics/http.test.cjs#revoke","tests/integration/analytics/http.test.cjs#outage","tests/integration/analytics/recovery.test.cjs#recover","tests/integration/analytics/recovery.test.cjs#dimensions","tests/integration/analytics/recovery.test.cjs#operatorMismatch","tests/integration/analytics/recovery.test.cjs#bidirectional","tests/integration/analytics/recovery.test.cjs#closingAtBoundary","tests/integration/analytics/recovery.test.cjs#liveAnalytics","tests/support/replacement.cjs#replacement","tests/e2e/analytics.mjs#browser","tests/integration/analytics/http.test.cjs#partial","tests/integration/analytics/http.test.cjs#activity"]
TF-RUN | sha256:f19d7f97ea7407f6261de546fdf04c35120824cde49fb4fc9becf130c65392b2 | pnpm test:go:race | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | AN-02 AN-03 AN-05 | ["tradeflow.local/analytics/internal/ingestion#TestPrefix","tradeflow.local/analytics/internal/recovery#TestReportMeasurementScope","tradeflow.local/analytics/internal/httpapi#TestContext"]
TF-RUN | sha256:f19d7f97ea7407f6261de546fdf04c35120824cde49fb4fc9becf130c65392b2 | pnpm arch:check | linux/x64 Node v26.15.1 WSL2 Arch, Docker Desktop 29.5.3 16 CPU 15585 MiB, Chromium 159, PostgreSQL 18, Redis 8, Kafka 4.2.1, ClickHouse 26.8, OpenSearch 3.5.0 | pass | AN-06 | ["tests/architecture/platform.test.mjs#AN-06: CLI проверяет диагностику Go и скрывает повреждённый ответ","tests/architecture/platform.test.mjs#AN-06: повтор замены после обрыва перезапуска читателя"]
```

Подтверждены AN-01…AN-08. Следующий шаг — повторная проверка PR в GitHub Actions. Полная приёмка `TF_ENVIRONMENT="$environment" pnpm platform:check --through 4.0` и [нагрузочные профили](TESTING.md) не запускались.

<a id="r47"></a>
## R47 · 29.12.2026 · Инфраструктура и результаты проверок в README

Основа — `main` на `caa10521287cfa4420b79087261fc6dcee0acb7e`. Изменена только документация. Отпечаток исходников: `sha256:f19d7f97ea7407f6261de546fdf04c35120824cde49fb4fc9becf130c65392b2`.

**BASE-07.** В начале [README](../README.md) показаны транзакция ставки, асинхронная доставка событий и [снимки Jaeger и Grafana](../README.md#observability). Результаты масштабирования и отката сверены с [R33](#r33), работа открытых вкладок — с [R35](#r35), восстановление копии и сохранение томов при обновлении Helm — с [R43](#r43). В [сценариях сбоев](../README.md#failures) ссылки ведут к исполняемым проверкам. Перед запуском Kubernetes указаны требования к машине и команда расчёта ресурсов.

```sh
node scripts/evidence.mjs 'WSL2 Arch, pnpm 12.31.0' pnpm arch:check
node scripts/evidence.mjs --report arch:check=BASE-07
pnpm docs:generate
sha256sum docs/TRACEABILITY.md
pnpm docs:generate
sha256sum docs/TRACEABILITY.md
pnpm docs:check
pnpm format:check
git diff --check
```

Все 210 архитектурных тестов прошли без пропусков, включая переходы из README к пути ставки, схеме `full`, проверке отказа и измерениям. Nx взял из кеша 14 предварительных сборок.

```text
TF-RUN | sha256:f19d7f97ea7407f6261de546fdf04c35120824cde49fb4fc9becf130c65392b2 | pnpm arch:check | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0 | pass | BASE-07 | ["tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs.test.mjs#BASE-07: из README доступны путь ставки, full, проверка отказа и измерения","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон"]
```

Следующий шаг — проверка PR в GitHub Actions. Для этой правки стенды заново не разворачивались. Полная приёмка и [нагрузочные профили](TESTING.md) остаются в общем плане проверок.

<a id="r48"></a>
## R48 · 29.12.2026 · От первого лота до расчёта в README

Основа — `main` на `4693f0c79a86b95e8a7259dc934b360840212d94`. Изменена только документация. Отпечаток исходников: `sha256:f19d7f97ea7407f6261de546fdf04c35120824cde49fb4fc9becf130c65392b2`.

**BASE-07.** [README](../README.md) открывает рассказ о платформе и продаже партии серверов за 110 000 ₽. Пример со сменой лидера и резервов связан с [первым аукционом](../README.md#demo) и [транзакцией ставки](../README.md#architecture). Суммы и роли сверены с [пошаговым сценарием](walkthroughs/demo.md) и снимками интерфейса. Результаты отдельных прогонов остались в журнале. Разделы о сбоях, мониторинге и выпуске обновлений объясняют, как инфраструктура поддерживает торги.

```sh
node scripts/evidence.mjs 'WSL2 Arch, pnpm 12.31.0' pnpm arch:check
node scripts/evidence.mjs --report arch:check=BASE-07
pnpm docs:generate
sha256sum docs/TRACEABILITY.md
pnpm docs:generate
sha256sum docs/TRACEABILITY.md
pnpm docs:check
pnpm format:check
git diff --check
```

Прошли все 210 архитектурных тестов без пропусков, включая проверку прямых ссылок из README на путь ставки, схему `full`, отказ Kafka и измерения поиска. Nx использовал кеш для 14 предварительных сборок.

```text
TF-RUN | sha256:f19d7f97ea7407f6261de546fdf04c35120824cde49fb4fc9becf130c65392b2 | pnpm arch:check | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0 | pass | BASE-07 | ["tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs.test.mjs#BASE-07: из README доступны путь ставки, full, проверка отказа и измерения","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон"]
```

Стенды не запускались. Следующий шаг при публикации — проверить отображение снимков и схемы в GitHub. Полная приёмка и [нагрузочные профили](TESTING.md) остаются в общем плане проверок.

<a id="r49"></a>
## R49 · 29.12.2026 · Семь исправлений v4.3.1

Основа — `main`, HEAD `a617152080b5fba7f32e840624b4e6ba7e00241c`. Перед работой `git status --short --branch` показывал только четыре неотслеживаемых файла с заданиями и дорожной картой. Локально изменены обработка событий, сверка и восстановление проекций, оператор стенда, Helm, проверка доли побед, тесты, спецификации, инструкции и реестр. Миграции PostgreSQL 0021–0022 и ClickHouse 0003 добавлены после существующих. Порядок блокировок торгов, расчёты, доступ к деньгам и значения контрольных продаж сохранены.

### Воспроизведение и проверка исправлений

До правок проверялись конкретные утверждения на прежнем коде. После правок те же сценарии прошли в соответствующих профилях. Команды для воспроизведения из корня после сборки серверов и тестовых бинарников:

```sh
go -C apps/analytics test -mod=readonly ./internal/ingestion -run TestIncidentReason
node tests/support/isolated-runner.cjs --analytics
node tests/support/isolated-runner.cjs --analytics-recovery
node --test --test-name-pattern='пересмотр' tests/architecture/platform.test.mjs
node tests/support/isolated-runner.cjs --search-pages
node --test --test-name-pattern='сохранённый R2' deploy/tests/gitops.test.mjs
node --test --test-name-pattern='контрольная сумма Prometheus' deploy/charts/tradeflow/tests/charts.test.mjs
node tests/support/isolated-runner.cjs --analytics-http
```

1. **EV-06, AN-06.** В `wrongKey` верное событие с другим ключом прошло через Kafka и Go. До исправления после подтверждения DLQ в PostgreSQL стоял `INVALID_EVENT`. Теперь `Decode` различает `WRONG_CHANNEL`, `UNSUPPORTED_VERSION` и `INVALID_EVENT`; `Quarantine.Store` передаёт причину без текста исключения. Проверены указатель DLQ, диагностика, исходные байты, повтор и отказ при недоступности карантина. Для старого `INVALID_EVENT` план хранит обе причины. [Замена](runbooks/quarantine-and-redrive.md) связывает только подтверждённые случаи без фиктивных меток redrive.
2. **EV-06, AN-02, AN-06.** В `registeredRedrive` после закрытия случая строгая сверка возвращала `ANALYTICS_UNAVAILABLE`. Теперь `Reader.atSnapshot` проверяет физические записи до дедупликации, `confirmDeliveries` сверяет ссылки `Proof` версии 2 с журналом и аудитом. Прошли строгая проверка, переключение и возврат, повтор ставки и продажи, чтение через NestJS: одна покупка на `"11000000"` копеек. `historicalDelivery` обновляет прежнюю схему дважды, проверяет строки без ID случая и отклоняет чужую или неподтверждённую копию. [Обновление и диагностика](runbooks/analytics-rebuild.md#upgrade).
3. **EV-06, SE-08.** В `reviseAfterMove` после потери ответа OpenSearch и нового случая в A повтор возвращал `PLAN_CHANGED`, отзыв — `EFFECT_POSSIBLE`, команда `--revise` отсутствовала. Теперь `replacement` и `appendRevision` сохраняют историю одного UUID. Проверены режим PostgreSQL до согласования, потеря локального сохранения, повтор после COMMIT, один перенос alias, две связи, одна активная B и запрет отката на A. [Пересмотр](runbooks/search-reindex.md#revise) требует отдельного подтверждения нового хеша.
4. **EV-09, AN-06, SE-08.** В `upgradeAnalytics` и `upgradeSearch` при обновлении со схемы 0017 проверенная позиция осталась 90, а Kafka уже подтвердила 100. Обычное переключение давало `UNPROVEN_PROGRESS`, аварийное — `NO_REBUILD_REQUIRED`. Теперь `replacementRanges` требует доказанного расхождения и [свежего снимка](runbooks/kafka-backlog.md). Старый снимок отклонён. После перехода позиции A по-прежнему 90 и 100. В поиске один новый случай появился после переноса alias, ещё один — перед транзакцией фиксации; обе устаревшие попытки остановлены. Принята третья редакция без второго переноса. Сохранены контроль со сверенной группой, ротация 10 → `[50,100)` и точность выше 2⁵³.
5. **KUBE-09.** В `savedRetry` после записи R2 и до отправки прежний `inspectRecovery` искал отказ B вместо отказа R1. Теперь он проверяет Application, HEAD и терминальный результат предыдущей попытки на том же SHA, а `startSync` повторяет проверку перед записью. При чужих ID, SHA или UID, неопределённом исходе и таймауте новая попытка не создаётся. [Восстановление GitOps](runbooks/cluster-rollback.md).
6. **KUBE-01, KUBE-05.** В `monitoringChecksum` изменение правил сохраняло прежний шаблон Pod. Теперь аннотация `tradeflow.local/prometheus-config` зависит от обеих итоговых секций ConfigMap. Проверены раздельные изменения правил и опроса, повтор рендера и смена тега; `promtool` проверил пять профилей. [Проверка работающего Prometheus](../deploy/README.md).
7. **AN-03, AN-04, AN-05.** До исправления `sellerContradiction` вернул 1 из 2, 50% и `confirmed` при `INCOMPLETE_HISTORY`. В `integrity.sql` признак `disputed_seller` учитывает доступные ставки и последнюю версию лота. Теперь HTTP 200 сохраняет достоверные суммы, для доли возвращаются `null` и `incomplete`. В браузере видны прочерк и объяснение; в чистом поколении — 1 из 1 и 100%. Проверены повтор чтения при изменении ревизии, границы периода и другая компания. [Точные данные](../specs/analytics/company-reports.md).

**Совместные проверки.** В `recover` (1 + 2, 2 + 7) адресная повторная доставка сохранила одну покупку и одно участие. При противоречии во второй продаже сохранились по `"11000000"` копеек покупки и продажи, но видимые 1 из 2 не дали подтверждённого процента. Случай с неверным ключом закрыт заменой. После неё выдача NestJS и ID сделок чистого поколения совпали с PostgreSQL. В `upgradeSearch` (3 + 4) читатель до завершения перешёл на PostgreSQL. Повторы после `PLAN_CHANGED` и потери ответа COMMIT проверялись из новых процессов с независимой сверкой alias, состояния оператора и записей PostgreSQL.

В сценариях CLI проекций тестовый адаптер Compose направлял команды к уже работающим сервисам изолированного стенда. Проверялись реальные процессы CLI и Go control, PostgreSQL, Kafka, OpenSearch, ClickHouse и ответы NestJS. Для миграций проверены чистая установка и переход со старых схем. Обновление целиком сохранённого Compose-стенда предыдущего выпуска в этот прогон не входило.

**Повтор при обновлении ClickHouse.** В `historicalDelivery` воспроизведено состояние после обрыва между записью строки и подтверждением Kafka. Тест загрузил реальные строки redrive в схему 0001–0002 без `caseId`, применил 0003 и добавил повтор той же позиции с `caseId`. Первая реализация сверки возвращала `ANALYTICS_UNPROVEN_SOURCE` из-за разницы в заполнении поля. Теперь оператор сначала находит единственный подтверждённый случай для старой строки по журналу и аудиту, затем сравнивает обе ссылки. Строгая сверка прошла при обоих порядках строк. Два возможных случая для старой строки либо два разных подтверждённых случая на одной позиции вызвали отказ без смены поколения. После этой правки профильные команды запускались заново; результаты предыдущего дерева не переносились.

**Ошибки при разработке.** В новой миграции 0021 исправлено преобразование UUID в байты через `text`. В тесте совмещённых сценариев разделены ожидания для повреждённого и чистого поколений. Архитектурная проверка выявила прямой импорт из внутреннего модуля Kafka, исправлен импорт через публичный вход. В одном предварительном прогоне `node tests/support/isolated-runner.cjs --search-pages` ранее существовавший `recoverSwitch` завершился с `SEARCH_MISMATCH`. Причина не установлена. Два отдельных полных прогона `pnpm test:search`, включая итоговый, прошли с `recoverSwitch`, `upgradeSearch`, `reviseAfterMove`, браузером и проверкой освобождения PIT. Условия сверки сохранены.

### Проверки на временных стендах

Стенды работали по очереди. Для Helm с наблюдаемостью `pnpm k8s:budget --profile core --observability` потребовал 4650m CPU, 8864 МиБ памяти и 30720 МиБ диска. Для GitOps `pnpm k8s:budget --gitops` — 5350m, 10016 и 33792 МиБ. В обоих случаях ресурсов хватало. Оператор проверял отпечаток kubeconfig, владельца, UID пространств имён и контейнер узла.

**Helm.** В `monitoringUpgrade` на прежнем шаблоне после изменения ConfigMap API того же процесса по-прежнему не показывал `TradeFlowRoleMissing`. На одном релизе без смены образа и Deployment проверены `/api/v1/rules` и `/api/v1/targets`: с новой аннотацией окно тревоги и интервал опроса составили 90 и 10 с; после изменения правила — 95 и 10 с; после изменения опроса — 95 и 12 с. Каждое такое обновление меняло UID Pod. Повторная установка и изменение только Grafana сохранили UID. Откат вернул 90 и 10 с. В `roleFailure` сработали `TradeFlowScrapeDown` при известной недоступной цели и `TradeFlowRoleMissing` после исчезновения всех целей worker. При 2 → 1 → 0 → 1 проверены ожидание и снятие тревоги. После штатной очистки Helm временного узла и каталога стенда не осталось.

В итоговом прогоне последовательность первых восьми знаков UID Prometheus: `5a49af86` → `5a49af86` (старый шаблон) → `1c98bd8d` → `04291d12` → `e918f597` → `e918f597` → `e918f597` → `9dbdd73f` (откат). Тест сравнивал полные UID.

**GitOps.** В `resumeCompensation` после отказа B первая попытка возврата R1 остановилась на PreSync. Причина устранена в окружении мигратора без нового коммита. После сохранения R2 до отправки процесс прерван. Новый процесс сопоставил статус оператора с `Failed` в Argo CD и продолжил сохранённую R2. Проверены также потеря ответа после отправки и остановка до принятия результата: один компенсирующий коммит R, одна успешная синхронизация R2, те же UID завершённых хуков, тег A, исходный предшественник A, одна сделка и одна проводка SETTLE. В паре 5 + 6 Helm и Argo CD управляли выпусками на разных временных стендах.

Итоговый `k8s:test:gitops` завершился в 14:28 UTC. Прошли `argoHeadlamp`, `resumeCompensation`, `failedRelease`, `resumeOperation` и `gitopsRound`. После штатного удаления одноразовых стендов проверены контейнеры, сети, тома и каталоги стендов. В локальном кеше Docker остались 28 тегов сборок `tradeflow-*:tf-*`. Прямую очистку образов не выполняли: штатное удаление образов с проверкой владельца предусмотрено для постоянных стендов.

### Команды и свидетельства

Среда — `linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB`. Отпечаток `node scripts/docs.mjs --version` — `sha256:86e93da51f3e90862db72249366c6f5cf959f53eb96d62790f1631bc0cfcc41a`.

```sh
environment='WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB'
node scripts/docs.mjs --version
node scripts/evidence.mjs "$environment" pnpm lint
node scripts/evidence.mjs "$environment" pnpm format:check
node scripts/evidence.mjs "$environment" pnpm typecheck
node scripts/evidence.mjs "$environment" pnpm check:go
node scripts/evidence.mjs "$environment" pnpm events:check
node scripts/evidence.mjs "$environment" pnpm test:go:race
node scripts/evidence.mjs "$environment" pnpm api:check
node scripts/evidence.mjs "$environment" pnpm arch:check
node scripts/evidence.mjs "$environment" pnpm test:go:contracts
node scripts/evidence.mjs "$environment" pnpm k8s:check
node scripts/evidence.mjs "$environment" pnpm test:events
node scripts/evidence.mjs "$environment" pnpm test:notifications
node scripts/evidence.mjs "$environment" pnpm test:race
node scripts/evidence.mjs "$environment" pnpm test:analytics
node scripts/evidence.mjs "$environment" pnpm test:search
pnpm k8s:budget --profile core --observability
node scripts/evidence.mjs "$environment" pnpm k8s:test:core
pnpm k8s:budget --gitops
node scripts/evidence.mjs "$environment" pnpm k8s:test:gitops
node scripts/evidence.mjs --report
node scripts/evidence.mjs --report \
  arch:check=BASE-01,BASE-06,BASE-07,BASE-08,EV-09,AN-06,SE-05,SE-08 \
  events:check=EV-07 \
  test:go:race=EV-06,EV-07,AN-02,AN-03,AN-05,AN-06 \
  test:go:contracts=EV-07 \
  test:events=EV-03,EV-04,EV-05,EV-06,EV-08,EV-09 \
  test:notifications=NT-01,NT-02,NT-03 \
  test:analytics=AN-01,AN-02,AN-03,AN-04,AN-05,AN-06,AN-07,AN-08 \
  test:search=SE-01,SE-02,SE-03,SE-04,SE-05,SE-06,SE-07,SE-08 \
  k8s:check=KUBE-01,KUBE-09,KUBE-11 \
  k8s:test:core=KUBE-02,KUBE-03,KUBE-04,KUBE-05,KUBE-06,KUBE-07,KUBE-08 \
  k8s:test:gitops=KUBE-09,KUBE-11
```

Проверка воспроизводимости матрицы после записи результатов в журнал:

```sh
pnpm docs:generate
sha256sum docs/TRACEABILITY.md
pnpm docs:generate
sha256sum docs/TRACEABILITY.md
pnpm docs:check
git diff --check
node scripts/docs.mjs --version
git status --short --branch
```

Проверены 40 операций HTTP, 7 схем и 4 потока событий. Публичная схема осталась прежней. Прошли 211 архитектурных проверок, 51 проверка Kubernetes и 14 модульных проверок поиска без пропусков. В `test:race` прошли 20 серий на разных соединениях (`TF_RACE_SEED=3254302115`). Nx использовал кеш для 9 из 24 задач `typecheck` и 14 из 14 подготовительных сборок в `arch:check`, `test:events`, `test:notifications`, `test:race` и `test:search`. Именованные проверки запускались после сборок. Проверки Go с внешними хранилищами запускаются отдельными тестовыми бинарниками на стенде аналитики. Пропуски этих сценариев в модульном прогоне Go не учитываются как подтверждение.

**Итог v4.3.1.** Все 17 команд под управлением `evidence.mjs` завершились с кодом 0. Для 11 команд с привязками к критериям строки ниже совпадают с выводом `--report`. [Матрица](TRACEABILITY.md) подтверждает 34 из 86 критериев, включая все 11 из задания: EV-06, EV-09, AN-02, AN-03, AN-04, AN-05, AN-06, SE-08, KUBE-01, KUBE-05, KUBE-09.

Две генерации `docs/TRACEABILITY.md` дали побайтово одинаковый результат (63 387 байт, SHA-256 `f9a77c7a5b8ead42ff70f8c4440d7912a55991dbbf1bca77d46348bdbea7b203`). `pnpm docs:check` проверил 80 документов и 86 требований. `git diff --check` прошёл. Ветка и HEAD сохранены.

**Границы проверки.** Браузерные сценарии изменённых областей вошли в `pnpm test:analytics` и `pnpm test:search`. Вне целевого прогона остались общие `pnpm test`, `pnpm test:integration`, `pnpm test:smoke`, `pnpm test:e2e`, `pnpm test:dev`, `pnpm demo:proof`, оценка поиска `pnpm search:evaluate` и отдельные стенды `pnpm k8s:test:profiles`, `pnpm k8s:test:headlamp`. Для многочасового прогона и нагрузочных профилей `pnpm test:load` нужно отдельное поручение. Следующий шаг общей приёмки — [полный план](TESTING.md) `pnpm platform:check --through 4.0` и отдельная проверка `pnpm test:observability`. При изменении исходников потребуются новые свидетельства.

Для шести ID выполнена часть команд из реестра. Чтобы подтвердить BASE-08, нужны ещё `pnpm test:load`, `pnpm demo:proof`, `pnpm test:integration` и `pnpm test:smoke`; для NT-01 и NT-03 — `pnpm test:integration`; для SE-06 — `pnpm test`; для KUBE-03 — `pnpm test:e2e`; для KUBE-11 — `pnpm k8s:test:headlamp`. Отдельная успешная строка `TF-RUN` для такого ID подтверждает только указанный в ней набор проверок.

```text
TF-RUN | sha256:86e93da51f3e90862db72249366c6f5cf959f53eb96d62790f1631bc0cfcc41a | pnpm k8s:test:gitops | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | KUBE-09 KUBE-11 | ["deploy/tests/gitops.mjs#resumeCompensation","deploy/tests/gitops.mjs#gitopsRound","deploy/tests/gitops.mjs#resumeOperation","deploy/tests/gitops.mjs#failedRelease","deploy/tests/headlamp.mjs#argoHeadlamp"]
TF-RUN | sha256:86e93da51f3e90862db72249366c6f5cf959f53eb96d62790f1631bc0cfcc41a | pnpm k8s:test:core | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | KUBE-02 KUBE-03 KUBE-04 KUBE-05 KUBE-06 KUBE-07 KUBE-08 | ["deploy/tests/core.mjs#coldStart","deploy/tests/edge.mjs#originCheck","deploy/tests/edge.mjs#edgeRound","deploy/tests/upgrade.mjs#webUpgrade","deploy/tests/rolling.mjs#rolling","deploy/tests/discrepancy.mjs#discrepancy","deploy/tests/scale.mjs#scale","deploy/tests/monitoring.mjs#monitoringUpgrade","deploy/tests/network.mjs#independentSeries","deploy/tests/network.mjs#roleFailure","deploy/tests/promtool.mjs#promtool","deploy/tests/network.mjs#network","deploy/tests/network.mjs#telemetry","deploy/tests/resume.mjs#resumeWithData","deploy/tests/upgrade.mjs#upgrade","deploy/tests/upgrade.mjs#pendingUpgrade"]
TF-RUN | sha256:86e93da51f3e90862db72249366c6f5cf959f53eb96d62790f1631bc0cfcc41a | pnpm arch:check | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | BASE-01 BASE-06 BASE-07 BASE-08 EV-09 AN-06 SE-05 SE-08 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs.test.mjs#BASE-07: из README доступны путь ставки, full, проверка отказа и измерения","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда","tests/architecture/platform.test.mjs#EV-09: CLI показывает границу утраченной партиции и скрывает посторонний текст","tests/architecture/platform.test.mjs#AN-06: CLI проверяет диагностику Go и скрывает повреждённый ответ","tests/architecture/platform.test.mjs#AN-06: повтор замены после обрыва перезапуска читателя","tests/architecture/platform.test.mjs#SE-05: OpenSearch отклоняет доступный группе ключ узла и символьную ссылку","tests/architecture/platform.test.mjs#SE-05: Compose передаёт клиентам поиска только сертификат CA","tests/architecture/platform.test.mjs#SE-08: пересмотр требует исходного pending и не подтверждает новый хеш","tests/architecture/platform.test.mjs#SE-08: отзыв намерения требует своего UUID и доказанного отсутствия эффекта"]
TF-RUN | sha256:86e93da51f3e90862db72249366c6f5cf959f53eb96d62790f1631bc0cfcc41a | pnpm events:check | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | EV-07 | ["tests/contracts/events/events.test.mjs#EV-07: канонические суммы, версии, закрытый документ и совместимый читатель"]
TF-RUN | sha256:86e93da51f3e90862db72249366c6f5cf959f53eb96d62790f1631bc0cfcc41a | pnpm test:go:race | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | EV-06 EV-07 AN-02 AN-03 AN-05 AN-06 | ["tradeflow.local/analytics/internal/ingestion#TestIncidentReason","tradeflow.local/analytics/internal/kafka#TestQuarantineFailureStopsPrefix","tradeflow.local/analytics/internal/contracts#TestCompatibility","tradeflow.local/analytics/internal/ingestion#TestPrefix","tradeflow.local/analytics/internal/kafka#TestRecoveryAddress","tradeflow.local/analytics/internal/recovery#TestReportMeasurementScope","tradeflow.local/analytics/internal/clickhouse#TestSellerProof","tradeflow.local/analytics/internal/httpapi#TestContext","tradeflow.local/analytics/internal/clickhouse#TestPhysicalSource"]
TF-RUN | sha256:86e93da51f3e90862db72249366c6f5cf959f53eb96d62790f1631bc0cfcc41a | pnpm test:go:contracts | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | EV-07 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility"]
TF-RUN | sha256:86e93da51f3e90862db72249366c6f5cf959f53eb96d62790f1631bc0cfcc41a | pnpm test:events | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | EV-03 EV-04 EV-05 EV-06 EV-08 EV-09 | ["tests/integration/events/events.test.cjs#brokerOutage","tests/integration/events/events.test.cjs#ackCrash","tests/integration/events/events.test.cjs#ordering","tests/integration/events/recovery.cjs#quarantine","tests/integration/events/archive.test.cjs#upgrade","tests/integration/events/recovery.cjs#lostRange","tests/integration/events/recovery.cjs#progressMismatch"]
TF-RUN | sha256:86e93da51f3e90862db72249366c6f5cf959f53eb96d62790f1631bc0cfcc41a | pnpm test:notifications | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | NT-01 NT-02 NT-03 | ["tests/integration/notifications/notifications.test.cjs#crash","tests/integration/notifications/notifications.test.cjs#recover","tests/integration/notifications/notifications.test.cjs#rollback"]
TF-RUN | sha256:86e93da51f3e90862db72249366c6f5cf959f53eb96d62790f1631bc0cfcc41a | pnpm test:analytics | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | AN-01 AN-02 AN-03 AN-04 AN-05 AN-06 AN-07 AN-08 | ["tests/integration/analytics/analytics.test.cjs#golden","tests/integration/analytics/analytics.test.cjs#restart","tests/integration/analytics/analytics.test.cjs#incident","tests/support/analytics-incident.cjs#wrongKey","tests/integration/analytics/analytics.test.cjs#conflicts","tests/integration/analytics/http.test.cjs#scoped","tests/integration/analytics/http.test.cjs#integrity","tests/integration/analytics/http.test.cjs#sellerContradiction","tests/integration/analytics/analytics.test.cjs#reorder","tests/integration/analytics/http.test.cjs#reports","tests/integration/analytics/http.test.cjs#revoke","tests/integration/analytics/http.test.cjs#outage","tests/e2e/analytics.mjs#seller","tests/integration/analytics/recovery.test.cjs#recover","tests/integration/analytics/recovery.test.cjs#dimensions","tests/integration/analytics/recovery.test.cjs#operatorMismatch","tests/integration/analytics/recovery.test.cjs#bidirectional","tests/integration/analytics/recovery.test.cjs#closingAtBoundary","tests/integration/analytics/recovery.test.cjs#liveAnalytics","tests/integration/analytics/recovery.test.cjs#registeredRedrive","tests/integration/analytics/recovery.test.cjs#historicalDelivery","tests/integration/analytics/recovery.test.cjs#upgradeAnalytics","tests/support/replacement.cjs#replacement","tests/e2e/analytics.mjs#browser","tests/integration/analytics/http.test.cjs#partial","tests/integration/analytics/http.test.cjs#activity"]
TF-RUN | sha256:86e93da51f3e90862db72249366c6f5cf959f53eb96d62790f1631bc0cfcc41a | pnpm test:search | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | SE-01 SE-02 SE-03 SE-04 SE-05 SE-06 SE-07 SE-08 | ["tests/integration/search/search.test.cjs#shadow","tests/e2e/search.mjs#catalogBrowser","tests/integration/search/search.test.cjs#replay","apps/search/test/search.test.cjs#SE-04: после частичного отказа повторяется только 429, неожиданный размер ответа останавливает пакет","tests/support/opensearch.cjs#privateConfig","apps/search/test/pits.test.cjs#SE-06: остановка реплики сохраняет выданный PIT и отменяет открытие","tests/integration/search/pages.test.cjs#pages","tests/integration/search/pages.test.cjs#snapshotBudget","tests/e2e/search.mjs#emptyNavigation","tests/e2e/search.mjs#continuationBrowser","tests/integration/search/pages.test.cjs#outage","tests/integration/search/pages.test.cjs#generations","tests/integration/search/pages.test.cjs#recoverSwitch","tests/integration/search/pages.test.cjs#liveSwitch","tests/integration/search/pages.test.cjs#lostSwitchRange","tests/integration/search/pages.test.cjs#replaceDamaged","tests/integration/search/pages.test.cjs#reviseAfterMove","tests/integration/search/pages.test.cjs#upgradeSearch"]
TF-RUN | sha256:86e93da51f3e90862db72249366c6f5cf959f53eb96d62790f1631bc0cfcc41a | pnpm k8s:check | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | KUBE-01 KUBE-09 KUBE-11 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles","deploy/charts/tradeflow/tests/charts.test.mjs#roleAlerts","deploy/charts/tradeflow/tests/charts.test.mjs#monitoringChecksum","deploy/tests/devtools.test.mjs#devtoolsFlag","deploy/tests/devtools.test.mjs#devtoolsResources","deploy/tests/devtools.test.mjs#devtoolsBudget","deploy/tests/stand.test.mjs#standNames","deploy/tests/stand.test.mjs#destroyCommand","deploy/tests/stand.test.mjs#destroyGuards","deploy/tests/stand.test.mjs#unusedClaims","deploy/tests/stand.test.mjs#volumeIdentity","deploy/tests/image-retirement.test.mjs#ownedImages","deploy/tests/image-retirement.test.mjs#protectedImages","deploy/tests/image-retirement.test.mjs#cleanupErrors","deploy/tests/gitops.test.mjs#savedRetry","deploy/tests/headlamp.test.mjs#operatorPolicy","deploy/tests/headlamp.test.mjs#staleSession","deploy/tests/headlamp.test.mjs#automaticBudget","deploy/tests/headlamp.test.mjs#automaticPort","deploy/tests/headlamp.test.mjs#automaticOwner","deploy/tests/headlamp.test.mjs#panelEviction","deploy/tests/headlamp.test.mjs#panelRecovery"]
```

<a id="r50"></a>
## R50 · 29.12.2026 · Проверка v4.3.1 перед публикацией

Ветка `fix/tradeflow-v4-3-1` объединяет пять исправлений из `fix/tradeflow-v4-3-1-projections` и два из `fix/tradeflow-v4-3-1-deploy`. Проверен HEAD `8dfe84ca2cccffae2d406f42c18043a9a3d1b362` на базе `a617152080b5fba7f32e840624b4e6ba7e00241c`. Четыре локальных файла Markdown в корне остались вне Git. Во время записи результатов менялась только документация.

Gitleaks принял UUID аукциона из открытого примера события за ключ API. В `TestIncidentReason` и `TestRecoveryAddress` значение теперь называется `auctionID`. Это единственное отличие исходников от [R49](#r49). UUID, сценарии, рабочий код и правила сканера сохранились. Проверка `go -C apps/analytics test -mod=readonly -count=1 -run '^(TestIncidentReason|TestRecoveryAddress)$' ./internal/ingestion ./internal/kafka` прошла. Gitleaks проверил коммиты от базы до HEAD и полный архив HEAD без срабатываний.

Новый отпечаток `node scripts/docs.mjs --version` — `sha256:cffc692b3b170946089adc373952ba315b99f0be08012851e1a847b266ca64b4`. Для 1046 входных файлов из Git он совпал с отпечатком рабочей копии. Команды, параметры среды и выбор ID для `node scripts/evidence.mjs --report` приведены в [R49](#r49), раздел «Команды и свидетельства». При первом запуске `pnpm lint` одновременно с `pnpm typecheck` отсутствовал `libs/backend/auction/dist/persistence.js`. После завершения сборки повтор `pnpm lint` прошёл без изменения исходников.

Прошли 211 архитектурных проверок, 51 проверка Kubernetes, 14 модульных тестов поиска и 20 серий `pnpm test:race` (`TF_RACE_SEED=3260416133`). На стендах проверены восстановление после обновления, повторная доставка, смена поколений и оба браузерных сценария отчёта продавца. Nx использовал кеш в 9 из 24 задач `typecheck` и во всех 14 подготовительных сборках для событий, уведомлений, гонок, аналитики и поиска. Проверки выполнялись после сборок. Сценарии Go с внешними хранилищами проверены в `pnpm test:analytics`.

Бюджеты обоих стендов проверены перед запуском. В `pnpm k8s:test:core` прошли 16 сценариев, включая проверку конфигурации через API Prometheus при обновлении и откате, а также срабатывание обеих тревог. После удаления стенда `pnpm k8s:test:gitops` подтвердил все пять сценариев, включая повтор сохранённой синхронизации R2 в Argo CD на прежнем SHA. После штатной очистки временных каталогов, контейнеров, сетей и томов стендов не осталось. В кеше Docker осталось 42 тега `tradeflow-*:tf-*`, до повторной проверки было 28.

Все 17 профильных команд прошли на одном отпечатке. Полностью подтверждены 34 из 86 критериев, включая все 11 для семи исправлений: EV-06, EV-09, AN-02–AN-06, SE-08, KUBE-01, KUBE-05 и KUBE-09. Общая приёмка и нагрузочные профили остаются отдельным этапом. Список оставшихся команд и ограничения проверки обновления Compose приведены в [R49](#r49).

Все 11 строк `TF-RUN` совпали с выводом `--report` (127 ключей проверок). Два запуска `pnpm docs:generate` дали побайтово одинаковую [матрицу](TRACEABILITY.md) с SHA-256 `774a55c2f2366fec519c3363d504f57f7f9dd0529440354932cfe7efd9d81642`. Прошли `pnpm docs:check` и `git diff --check`. Отпечаток исходников сохранился.

```text
TF-RUN | sha256:cffc692b3b170946089adc373952ba315b99f0be08012851e1a847b266ca64b4 | pnpm k8s:test:core | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | KUBE-02 KUBE-03 KUBE-04 KUBE-05 KUBE-06 KUBE-07 KUBE-08 | ["deploy/tests/core.mjs#coldStart","deploy/tests/edge.mjs#originCheck","deploy/tests/edge.mjs#edgeRound","deploy/tests/upgrade.mjs#webUpgrade","deploy/tests/rolling.mjs#rolling","deploy/tests/discrepancy.mjs#discrepancy","deploy/tests/scale.mjs#scale","deploy/tests/monitoring.mjs#monitoringUpgrade","deploy/tests/network.mjs#independentSeries","deploy/tests/network.mjs#roleFailure","deploy/tests/promtool.mjs#promtool","deploy/tests/network.mjs#network","deploy/tests/network.mjs#telemetry","deploy/tests/resume.mjs#resumeWithData","deploy/tests/upgrade.mjs#upgrade","deploy/tests/upgrade.mjs#pendingUpgrade"]
TF-RUN | sha256:cffc692b3b170946089adc373952ba315b99f0be08012851e1a847b266ca64b4 | pnpm k8s:test:gitops | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | KUBE-09 KUBE-11 | ["deploy/tests/gitops.mjs#resumeCompensation","deploy/tests/gitops.mjs#gitopsRound","deploy/tests/gitops.mjs#resumeOperation","deploy/tests/gitops.mjs#failedRelease","deploy/tests/headlamp.mjs#argoHeadlamp"]
TF-RUN | sha256:cffc692b3b170946089adc373952ba315b99f0be08012851e1a847b266ca64b4 | pnpm arch:check | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | BASE-01 BASE-06 BASE-07 BASE-08 EV-09 AN-06 SE-05 SE-08 | ["tests/architecture/delivery.test.mjs#BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub","tests/architecture/nx-graph.test.mjs#BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера","tests/architecture/go-project.test.mjs#BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета","tests/architecture/nx-graph.test.mjs#свежий граф Nx: все проекты, теги и зависимости, включая web → contracts","tests/architecture/docs.test.mjs#BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима","tests/architecture/docs.test.mjs#BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста","tests/architecture/docs.test.mjs#BASE-07: метод Go, receiver и подтест разрешаются по AST","tests/architecture/docs.test.mjs#BASE-07: из README доступны путь ставки, full, проверка отказа и измерения","tests/architecture/docs-evidence.test.mjs#BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста","tests/architecture/docs-evidence.test.mjs#BASE-07: события обычного и race-прогона Go различают pass, skip и fail","tests/architecture/evidence.test.mjs#BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон","tests/architecture/platform.test.mjs#BASE-08: версия, профиль и обязательные команды проверяются до старта стенда","tests/architecture/platform.test.mjs#EV-09: CLI показывает границу утраченной партиции и скрывает посторонний текст","tests/architecture/platform.test.mjs#AN-06: CLI проверяет диагностику Go и скрывает повреждённый ответ","tests/architecture/platform.test.mjs#AN-06: повтор замены после обрыва перезапуска читателя","tests/architecture/platform.test.mjs#SE-05: OpenSearch отклоняет доступный группе ключ узла и символьную ссылку","tests/architecture/platform.test.mjs#SE-05: Compose передаёт клиентам поиска только сертификат CA","tests/architecture/platform.test.mjs#SE-08: пересмотр требует исходного pending и не подтверждает новый хеш","tests/architecture/platform.test.mjs#SE-08: отзыв намерения требует своего UUID и доказанного отсутствия эффекта"]
TF-RUN | sha256:cffc692b3b170946089adc373952ba315b99f0be08012851e1a847b266ca64b4 | pnpm events:check | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | EV-07 | ["tests/contracts/events/events.test.mjs#EV-07: канонические суммы, версии, закрытый документ и совместимый читатель"]
TF-RUN | sha256:cffc692b3b170946089adc373952ba315b99f0be08012851e1a847b266ca64b4 | pnpm test:go:race | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | EV-06 EV-07 AN-02 AN-03 AN-05 AN-06 | ["tradeflow.local/analytics/internal/ingestion#TestIncidentReason","tradeflow.local/analytics/internal/kafka#TestQuarantineFailureStopsPrefix","tradeflow.local/analytics/internal/contracts#TestCompatibility","tradeflow.local/analytics/internal/ingestion#TestPrefix","tradeflow.local/analytics/internal/kafka#TestRecoveryAddress","tradeflow.local/analytics/internal/recovery#TestReportMeasurementScope","tradeflow.local/analytics/internal/clickhouse#TestSellerProof","tradeflow.local/analytics/internal/httpapi#TestContext","tradeflow.local/analytics/internal/clickhouse#TestPhysicalSource"]
TF-RUN | sha256:cffc692b3b170946089adc373952ba315b99f0be08012851e1a847b266ca64b4 | pnpm test:go:contracts | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | EV-07 | ["tradeflow.local/analytics/internal/contracts#TestCompatibility"]
TF-RUN | sha256:cffc692b3b170946089adc373952ba315b99f0be08012851e1a847b266ca64b4 | pnpm test:events | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | EV-03 EV-04 EV-05 EV-06 EV-08 EV-09 | ["tests/integration/events/events.test.cjs#brokerOutage","tests/integration/events/events.test.cjs#ackCrash","tests/integration/events/events.test.cjs#ordering","tests/integration/events/recovery.cjs#quarantine","tests/integration/events/archive.test.cjs#upgrade","tests/integration/events/recovery.cjs#lostRange","tests/integration/events/recovery.cjs#progressMismatch"]
TF-RUN | sha256:cffc692b3b170946089adc373952ba315b99f0be08012851e1a847b266ca64b4 | pnpm test:notifications | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | NT-01 NT-02 NT-03 | ["tests/integration/notifications/notifications.test.cjs#crash","tests/integration/notifications/notifications.test.cjs#recover","tests/integration/notifications/notifications.test.cjs#rollback"]
TF-RUN | sha256:cffc692b3b170946089adc373952ba315b99f0be08012851e1a847b266ca64b4 | pnpm test:analytics | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | AN-01 AN-02 AN-03 AN-04 AN-05 AN-06 AN-07 AN-08 | ["tests/integration/analytics/analytics.test.cjs#golden","tests/integration/analytics/analytics.test.cjs#restart","tests/integration/analytics/analytics.test.cjs#incident","tests/support/analytics-incident.cjs#wrongKey","tests/integration/analytics/analytics.test.cjs#conflicts","tests/integration/analytics/http.test.cjs#scoped","tests/integration/analytics/http.test.cjs#integrity","tests/integration/analytics/http.test.cjs#sellerContradiction","tests/integration/analytics/analytics.test.cjs#reorder","tests/integration/analytics/http.test.cjs#reports","tests/integration/analytics/http.test.cjs#revoke","tests/integration/analytics/http.test.cjs#outage","tests/e2e/analytics.mjs#seller","tests/integration/analytics/recovery.test.cjs#recover","tests/integration/analytics/recovery.test.cjs#dimensions","tests/integration/analytics/recovery.test.cjs#operatorMismatch","tests/integration/analytics/recovery.test.cjs#bidirectional","tests/integration/analytics/recovery.test.cjs#closingAtBoundary","tests/integration/analytics/recovery.test.cjs#liveAnalytics","tests/integration/analytics/recovery.test.cjs#registeredRedrive","tests/integration/analytics/recovery.test.cjs#historicalDelivery","tests/integration/analytics/recovery.test.cjs#upgradeAnalytics","tests/support/replacement.cjs#replacement","tests/e2e/analytics.mjs#browser","tests/integration/analytics/http.test.cjs#partial","tests/integration/analytics/http.test.cjs#activity"]
TF-RUN | sha256:cffc692b3b170946089adc373952ba315b99f0be08012851e1a847b266ca64b4 | pnpm test:search | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | SE-01 SE-02 SE-03 SE-04 SE-05 SE-06 SE-07 SE-08 | ["tests/integration/search/search.test.cjs#shadow","tests/e2e/search.mjs#catalogBrowser","tests/integration/search/search.test.cjs#replay","apps/search/test/search.test.cjs#SE-04: после частичного отказа повторяется только 429, неожиданный размер ответа останавливает пакет","tests/support/opensearch.cjs#privateConfig","apps/search/test/pits.test.cjs#SE-06: остановка реплики сохраняет выданный PIT и отменяет открытие","tests/integration/search/pages.test.cjs#pages","tests/integration/search/pages.test.cjs#snapshotBudget","tests/e2e/search.mjs#emptyNavigation","tests/e2e/search.mjs#continuationBrowser","tests/integration/search/pages.test.cjs#outage","tests/integration/search/pages.test.cjs#generations","tests/integration/search/pages.test.cjs#recoverSwitch","tests/integration/search/pages.test.cjs#liveSwitch","tests/integration/search/pages.test.cjs#lostSwitchRange","tests/integration/search/pages.test.cjs#replaceDamaged","tests/integration/search/pages.test.cjs#reviseAfterMove","tests/integration/search/pages.test.cjs#upgradeSearch"]
TF-RUN | sha256:cffc692b3b170946089adc373952ba315b99f0be08012851e1a847b266ca64b4 | pnpm k8s:check | linux/x64 Node v26.15.1 WSL2 Arch, pnpm 12.31.0, Go 1.27.5, Docker, 16 CPU, 15585 MiB | pass | KUBE-01 KUBE-09 KUBE-11 | ["deploy/charts/tradeflow/tests/charts.test.mjs#renderProfiles","deploy/charts/tradeflow/tests/charts.test.mjs#roleAlerts","deploy/charts/tradeflow/tests/charts.test.mjs#monitoringChecksum","deploy/tests/devtools.test.mjs#devtoolsFlag","deploy/tests/devtools.test.mjs#devtoolsResources","deploy/tests/devtools.test.mjs#devtoolsBudget","deploy/tests/stand.test.mjs#standNames","deploy/tests/stand.test.mjs#destroyCommand","deploy/tests/stand.test.mjs#destroyGuards","deploy/tests/stand.test.mjs#unusedClaims","deploy/tests/stand.test.mjs#volumeIdentity","deploy/tests/image-retirement.test.mjs#ownedImages","deploy/tests/image-retirement.test.mjs#protectedImages","deploy/tests/image-retirement.test.mjs#cleanupErrors","deploy/tests/gitops.test.mjs#savedRetry","deploy/tests/headlamp.test.mjs#operatorPolicy","deploy/tests/headlamp.test.mjs#staleSession","deploy/tests/headlamp.test.mjs#automaticBudget","deploy/tests/headlamp.test.mjs#automaticPort","deploy/tests/headlamp.test.mjs#automaticOwner","deploy/tests/headlamp.test.mjs#panelEviction","deploy/tests/headlamp.test.mjs#panelRecovery"]
```
