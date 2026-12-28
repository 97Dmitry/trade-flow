# TradeFlow

TradeFlow — оптовые аукционы для компаний. Покупатель Б предлагает **105 000 ₽** за партию. В одной транзакции PostgreSQL снимает резерв **100 000 ₽** у А, резервирует **105 000 ₽** у Б и фиксирует нового лидера. После `COMMIT` API возвращает квитанцию. Продавец получит деньги при расчёте сделки.

**[От ставки до проекций](docs/walkthroughs/from-bid-to-projections.md)** · [Карта full](docs/diagrams/containers.md#full) · [Проверка отказа Kafka](docs/TRACEABILITY.md#ev-03) · [Сравнение поиска](docs/evidence/performance.md#search)

[PlaceBidHandler](libs/backend/auction/src/application/place-bid/place-bid.handler.ts) · [Контрольный раунд `main`](tests/integration/auctions/golden.test.cjs#L159) · [Гонка `wallets`](tests/integration/auctions/races.test.cjs#L13) · [Правила](specs/README.md) · [Документация](docs/README.md)

## Попробовать торги

Нужны Docker Compose и свободный порт `8080`. Из корня запустите стенд и создайте раунд:

```sh
docker compose up --build -d --wait
docker compose run --rm --no-deps tools demo:round
```

Откройте [TradeFlow](http://127.0.0.1:8080) в трёх профилях браузера. Команда напечатает адреса и пароль для входа. Продавец `seller` публикует черновик из раздела «Мои лоты». У покупателей `a` и `b` по 150 000 ₽. Подтвердите 100 000 ₽ от А, затем 105 000 ₽ от Б. У А снова доступны все деньги, у Б — 45 000 ₽. В [полном раунде](docs/walkthroughs/demo.md) А возвращает лидерство за 8 секунд до конца торгов.

`docker compose down` останавливает стенд, сохраняя данные в локальном томе. Файл `.env` необязателен. Параметры портов, паролей и лимитов — в [примере окружения](.env.example).

### Торги с ботами и пополнение кошелька

Новая компания начинает с нулевым балансом. В обычном режиме продавец получает деньги после расчёта сделки. Для самостоятельной демонстрации выберите один способ запуска с `--devtools`:

- Разработка: `pnpm dev --devtools` → [приложение](http://127.0.0.1:3000).
- Compose: `TF_STACK=demo PROXY_PORT=18080 pnpm stack:up full --devtools` → [приложение](http://127.0.0.1:18080).
- Локальный Helm: `pnpm k8s:up --profile full --observability --devtools --port 18093`. Для обновления работающего стенда — `pnpm k8s:deploy --devtools`. [Выбор портов и отключение](deploy/README.md#devtools).

Войдите, создайте или выберите компанию, которой владеете, и откройте **DevTools** в меню. «Пополнить кошелёк» после подтверждения зачисляет **150 000 ₽** учебных средств.

Для первого запуска выберите «Активный» и нажмите **«Запустить ботов»**. 12 компаний выставляют лоты каждые 25–50 секунд и пробуют сделать ставку каждые 2–5 секунд. Опубликуйте свой лот в «Моих лотах» или участвуйте в «Торгах». В журнале DevTools видны принятые ставки и причины пропуска лота, например превышение предельной цены.

«Спокойный» и «Ажиотаж» дают другой темп. В любом профиле можно задать от 1 до 100 ботов, время работы, интервалы **для всей группы**, цены и длительность торгов, число и размер повышений. Чтобы боты торговались только за ваши лоты, установите приоритет 100 %. Чтобы два бота перебивали ставки друг друга на лоте третьего, запустите хотя бы трёх.

Боты не запускаются автоматически. «Остановить ботов» прекращает новые действия. Уже принятые ставки, лоты и проводки сохраняются. Для обычного запуска повторите команду без `--devtools`. [Правила демонстрации](specs/devtools.md).

### Один раунд глазами покупателя Б

| Б лидирует со ставкой 105 000 ₽ | А выигрывает за 110 000 ₽ |
| --- | --- |
| [![Торги и резерв покупателя](docs/screens/bidding.png)](docs/screens/bidding.png) | [![Итог торгов и история ставок](docs/screens/result.png)](docs/screens/result.png) |

Снимки из [браузерного сценария](tests/e2e/auction-round.mjs) на тестовых данных. Резерв Б вернулся в доступный остаток. На втором снимке со счёта Б также оплачена другая партия за 101,01 ₽.

## Как проходит ставка

### `core` · торги и расчёт

```mermaid
flowchart LR
  Browser[Браузер] <--> Proxy[Nginx]
  Proxy -->|Страницы| Web[Next.js]
  Proxy <-->|HTTP и Socket.IO| API[NestJS API]
  Web -->|Данные для SSR| API
  API --> DB[(PostgreSQL)]
  Worker <-->|Сроки, сделки и outbox| DB
  Worker -.->|Сигналы| Redis -.-> API
  CLI -->|Миграции и сверка| DB
```

### `full` · что происходит после фиксации

```mermaid
flowchart LR
  DB[(Журнал PostgreSQL)] -.-> Relay -.-> Kafka
  Kafka -.-> N[Уведомления] -.-> Redis
  Kafka -.-> G[Go consumer] --> C[(ClickHouse)]
  Kafka -.-> I[Индексатор] --> O[(OpenSearch)]
```

Пунктир — доставка с повторами, сплошные линии — запросы и записи. API запрашивает отчёт у Go API, а кандидатов из поиска повторно проверяет в PostgreSQL. [Подробная карта чтения и восстановления](docs/diagrams/containers.md#full) · [Границы процессов](docs/ARCHITECTURE.md) · [Панель и трасса ставки](docs/RUNBOOK.md#signals)

## Быстрая проверка

С Node.js 26, pnpm 12.31.0 и локальным Docker:

```sh
pnpm install --frozen-lockfile
pnpm demo:proof
```

[Демонстрация](tests/demo/demo-proof.cjs) поднимает отдельные PostgreSQL и Redis. Две компании одновременно предлагают одну цену. Принимается одна ставка, повтор возвращает ту же квитанцию. Затем лидер меняется, две попытки закрытия дают одну сделку, а проверка сверяет остатки с проводками.

[Правила ставки](specs/auctions/place-bid/spec.md) · [Тест двух покупателей](tests/integration/auctions/races.test.cjs#L13) · [Все проверки](docs/TESTING.md) · [Запуск для разработки](docs/RUNBOOK.md#development)

<a id="profiles"></a>

## События, аналитика и поиск

Базовый раунд работает с PostgreSQL и Redis. Ставка, резерв и событие фиксируются в одной транзакции PostgreSQL. В расширенном стенде relay читает подтверждённые события и передаёт их в Kafka. [Состав событий](docs/architecture/event-catalog.md) определяет, что получает каждый сервис.

| Профиль Compose | Что можно проверить | Команда |
| --- | --- | --- |
| `core` | Торги, резерв и расчёт в браузере | `pnpm test:e2e` |
| `events` | Доставку уведомлений через Kafka, повтор события и защиту от дублей | `pnpm test:events`, `pnpm test:notifications` |
| `analytics` | Отчёты на Go и ClickHouse, [сверку и переключение проекции](docs/runbooks/analytics-rebuild.md) | `pnpm test:analytics` |
| `search` | Каталог OpenSearch, [переиндексацию и возврат к PostgreSQL](docs/runbooks/search-reindex.md) | `pnpm test:search`, `pnpm search:evaluate` |
| `full` | Весь путь от ставки до уведомления, истории цены и поисковой выдачи | `pnpm platform:smoke --profile full` |

Для ручной работы создайте отдельный стенд, указав свободный порт и своё имя `TF_STACK`:

```sh
TF_STACK=demo PROXY_PORT=18080 pnpm stack:up full
TF_STACK=demo pnpm stack:status
```

Откройте [стенд](http://127.0.0.1:18080). На новом стенде каталог читает PostgreSQL. Для проверки выдачи OpenSearch выполните `TF_STACK=demo pnpm search:engine opensearch`, для возврата — `TF_STACK=demo pnpm search:engine postgres`. Переключение перезапускает API и прокси.

Для остановки с сохранением томов выполните `TF_STACK=demo pnpm stack:down`. Для повторного запуска `full` понадобятся то же имя, приватный файл `.env.tf-stack-demo` и каталог `.env.tf-stack-demo.pki`. [Требования к ресурсам и инструментам](docs/TESTING.md) · [Эксплуатация стендов](docs/RUNBOOK.md)

## Что происходит при сбое

| Сбой | Что видит пользователь | Что продолжает работать | Где тест | Как восстановить |
| --- | --- | --- | --- | --- |
| Остановилась Kafka | Отчёт и поиск отстают, уведомление уже в ленте | Ставки, кошельки и расчёт | [brokerOutage](docs/TRACEABILITY.md#ev-03) | [Вернуть брокер и проверить накопившиеся события](docs/runbooks/kafka-backlog.md) |
| ClickHouse получил сделку раньше ставок | Оборот виден, вместо доли побед — прочерк и предупреждение | Торги и оперативная сводка | [integrity](docs/TRACEABILITY.md#an-04) | [Сверить факты и восстановить историю](docs/runbooks/analytics-rebuild.md) |
| Потерян ответ смены alias OpenSearch | Возможна упрощённая выдача | PostgreSQL проверяет каждую карточку | [recoverSwitch](docs/TRACEABILITY.md#se-08) | [Повторить ту же операцию, сверить alias](docs/runbooks/search-reindex.md) |
| Целевая проекция не проходит проверку отката | Сохраняется текущая версия приложения | Действующие обработчики | [projectionRollback](docs/TRACEABILITY.md#kube-10) | [Исправить расхождение, повторить проверку](docs/runbooks/cluster-rollback.md) |
| Прерван выпуск Argo CD | Может обслуживать прежняя или новая версия | Зафиксированные сделки сохраняются | [resumeOperation](docs/TRACEABILITY.md#kube-09) | [Сопоставить ревизию Git с приложением и продолжить](docs/runbooks/cluster-rollback.md) |

## Структура кода и импорты

- [Web](apps/web/src): маршруты находятся в [app](apps/web/app), экраны — в `src/views`. Из другого слайса импортируйте через публичный вход, например `@/features/place-bid`. В `shared` у каждого сегмента свой вход: `@/shared/lib` для общих функций, `@/shared/lib/client` для хуков, `@/shared/api/server` для серверных запросов.
- [HTTP API](apps/api/src/http), [worker](apps/worker/src) и [CLI](apps/cli/src) используют операции [серверных контекстов](libs/backend) через `@tradeflow/<контекст>`. Регистрация NestJS и метаданные БД вынесены в `/nest` и `/persistence`, служебные операции — в `/cli`.
- [Контракты](libs/contracts) связывают API, web и обработчики событий: [доставку уведомлений](apps/notifications-delivery), [аналитику](apps/analytics) и [поиск](apps/search).

Если у каталога есть публичный `index.ts`, импортируйте из каталога. Внутри него используйте прямые относительные пути, чтобы избежать циклов. [Правила импортов и реэкспортов](docs/CODE_STYLE.md#public-entries) · [Пример входа домена](libs/backend/auction/src/domain/index.ts)

`pnpm arch:check` проверяет границы импортов. При разработке запускайте [проверки изменённой области](docs/TESTING.md). Полная приёмка всех профилей — `pnpm platform:check --through 4.0`. Номер `4.0` задаёт набор команд, включая Kubernetes. Изменения v4.1–v4.2 расширяют [сценарии](specs/platform.md) в этих командах. [Матрица](docs/TRACEABILITY.md) связывает каждый критерий с кодом, тестом и результатом прогона.

<a id="kubernetes"></a>

## Kubernetes

Из корня проекта при запущенном Docker выполните одну команду:

```sh
pnpm k8s:up --profile full --observability --devtools --port 18093
```

Без `TF_KIND` стенд называется `tradeflow`, контейнер в Docker — `tradeflow-control-plane`. Откройте [TradeFlow](http://127.0.0.1:18093) или [DevTools](http://127.0.0.1:18093/devtools). `pnpm k8s:status` показывает состояние, `pnpm k8s:down` ставит стенд на паузу с сохранением данных. Для возобновления повторите команду запуска.

При создании можно выбрать `core`, `events`, `analytics`, `search` или `full`. Для отдельного стенда под управлением Argo CD выполните `TF_KIND=gitdemo pnpm k8s:gitops --port 18092`. Для именованного стенда указывайте его `TF_KIND` при каждом вызове. [Требования, профили и остановка](deploy/README.md) · [Откат выпуска](docs/runbooks/cluster-rollback.md).

С `--devtools` Helm автоматически открывает [Headlamp](http://127.0.0.1:4466) на локальной машине. `pnpm k8s:headlamp` показывает путь к текущему файлу токена. Сеанс меняется каждые 30 минут, для повторного входа нужен новый токен. Без DevTools эта команда запускает панель на один сеанс. [Вход, права и остановка](deploy/README.md#headlamp).

## Границы демо

Стенд рассчитан на локальную работу. Рубли виртуальные, платёжного провайдера и подтверждения почты нет. Не открывайте стенд для внешнего доступа. Для заполнения каталога другими лотами есть `docker compose run --rm --no-deps tools demo:catalog`.

[Критерии приёмки](specs/acceptance.md) · [Архитектурные решения](docs/ARCHITECTURE.md#decisions) · [Измерения](docs/PERFORMANCE.md) · [Эксплуатация](docs/RUNBOOK.md)
