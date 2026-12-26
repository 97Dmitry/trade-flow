# Процессы и сеть

[Архитектура](../ARCHITECTURE.md) · [Compose](../../infra/docker-compose.yml) · [Запуск и диагностика](../RUNBOOK.md)

```mermaid
flowchart LR
  user[Браузер] -->|HTTP и WebSocket| proxy[Nginx]
  proxy -->|Страницы| web[Next.js]
  proxy -->|/api/v1 и /socket.io| api[API]
  web -->|SSR: GET с cookie сессии| api
  api -->|Команды и снимки| db[(PostgreSQL)]
  api -->|Лимиты| redis[(Redis)]
  db -->|Сроки и outbox| worker[Worker]
  worker -->|Расчёт и аренда событий| db
  worker -->|Публикация| redis
  redis -->|Подписка| api
  cli[CLI] -->|Миграции, демоданные, сверка| db
```

Для браузера есть одна точка входа. [Nginx](../../infra/nginx/default.conf.template) направляет `/api/v1/*` и `/socket.io/*` в API, сохраняя префикс и WebSocket Upgrade. Остальные пути ведут в web. При [серверном рендеринге](https://nextjs.org/docs/app/guides/self-hosting) web обращается к API по внутреннему адресу, передаёт только cookie сессии и сверяет организацию с членствами пользователя. База и брокер не публикуют порты в обычном стеке Compose.

Одноразовый процесс `migrate` завершается перед стартом API и worker. Владелец схемы нужен только мигратору. Для прикладных запросов действует [отдельная роль](../../db/bootstrap/application-role.sql). `tools` запускает CLI по запросу.

При потере Redis команды по-прежнему фиксируются в PostgreSQL. Публикатор повторяет отправку, клиент сверяет состояние по HTTP. При потере PostgreSQL API возвращает 503 на проверке готовности. Статус процесса и готовность к операциям проверяются раздельно.

Профиль `observability` добавляет сбор метрик API и worker в Prometheus, трассировки в Jaeger и панели Grafana. Эти сервисы не участвуют в принятии ставки.
