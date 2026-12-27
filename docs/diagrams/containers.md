# Процессы и сеть

[Архитектура](../ARCHITECTURE.md) · [Compose](../../infra/docker-compose.yml) · [Запуск и диагностика](../RUNBOOK.md)

## `core` · один раунд

```mermaid
flowchart TD
  user[Браузер] -->|HTTP и WebSocket| proxy[Nginx или Traefik]
  proxy -->|Страницы| web[Next.js]
  proxy -->|/api/v1 и /socket.io| api[API]
  web -->|SSR| api
  proxy -->|JS и CSS| static[Статика выпусков]
  api -->|Команды и снимки| db[(PostgreSQL)]
  api -->|Лимиты| redis[(Redis)]
  worker[Worker] -->|Сроки, расчёт и outbox| db
  worker -.->|Сигналы| redis
  redis -.->|Подписка| api
  cli[CLI] -->|Миграции и сверка| db
```

Сплошная стрелка показывает запрос или запись, пунктир — асинхронную доставку. [Nginx](../../infra/nginx/default.conf.template) и [Traefik](../../deploy/charts/tradeflow/templates/edge/traefik.yaml) направляют `/api/v1/*` и `/socket.io/*` в API, сохраняя префикс и WebSocket Upgrade. Только `/_next/static/` получает [файлы нескольких выпусков](../../specs/deployment/rollout.md#static). Страницы и RSC обслуживает web. При [серверном рендеринге](https://nextjs.org/docs/app/guides/self-hosting) web обращается к API по внутреннему адресу, передаёт только cookie сессии и сверяет организацию с членствами пользователя. База и брокер не публикуют порты в обычном стеке Compose.

Одноразовый процесс `migrate` завершается перед стартом API и worker. Владелец схемы нужен только мигратору. Для прикладных запросов действует [отдельная роль](../../db/bootstrap/application-role.sql). `tools` запускает CLI по запросу.

При потере Redis команды по-прежнему фиксируются в PostgreSQL. Публикатор повторяет отправку, клиент сверяет состояние по HTTP. При потере PostgreSQL API возвращает 503 на проверке готовности. Статус процесса и готовность к операциям проверяются раздельно.

Профиль `observability` добавляет сбор метрик API и worker в Prometheus, трассировки в Jaeger и панели Grafana. Эти сервисы не участвуют в принятии ставки.

<a id="full"></a>

## `full` · доставка после COMMIT

```mermaid
flowchart TD
  Core[API и worker] -->|Одна транзакция| PG[(PostgreSQL)]
  PG -.->|Журнал событий| R[Отдельный relay]
  R -.-> K[Kafka]
  K -.->|NotificationRecorded| D[Доставка уведомлений]
  K -.->|Лоты, ставки, сделки| A[Go consumer]
  K -.->|Документы каталога| I[Индексатор]
  D --> Q[(Очередь в PostgreSQL)]
  D -.->|Обновить ленту| Redis
  A --> C[(ClickHouse)]
  I --> O[(OpenSearch)]
```

Финансовая запись заканчивается в PostgreSQL. [Журнал событий](../architecture/event-catalog.md) сохраняет факты для независимых читателей; через outbox обновляются открытые страницы. Для конкретного уведомления выбирается один путь сигнала. В `events` работает отдельная доставка, в `analytics` к ней добавляются отчёты из ClickHouse, в `search` — каталог OpenSearch. В `full` работают обе проекции.

### Чтение и возврат после сбоя

```mermaid
flowchart TD
  UI[Браузер или SSR] --> API[NestJS: роль и компания]
  API -->|Отчёт| Go[Go API] --> CH[(ClickHouse)]
  API -->|Поиск| Read[Поисковый API] --> OS[(OpenSearch)]
  API -->|Права, карточки по ID, сводка| PG[(PostgreSQL)]
  PG ==>|Согласованный снимок| Export[Архив событий]
  Export ==>|Новое поколение| CH
  Export ==>|Новый индекс| OS
```

Жирные стрелки — [восстановление](../decisions/0012-projection-switch.md) из архива. Новая группа дочитывает Kafka с перекрытием; переключение разрешено после сверки фактов и позиций. Старая группа сохраняет возможность возврата. При обычном чтении [поиск](../runbooks/search-reindex.md) выдаёт кандидатов, API заново проверяет доступность и цену. При сбое [аналитики](../runbooks/analytics-rebuild.md) остаётся оперативная сводка из основной БД. [Пример одной ставки](../walkthroughs/from-bid-to-projections.md).
