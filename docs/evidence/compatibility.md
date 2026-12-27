# Проверенные сочетания версий

[Методика](../TESTING.md#platform) · [Журнал запусков](../PROGRESS.md)

| Участок | Среда и версии | Проверка и граница вывода |
| --- | --- | --- |
| Торги | Linux x64, Node.js 26.15.1, pnpm 12.31.0, PostgreSQL 18, Redis 8 | `pnpm test:integration`, `pnpm test:smoke`: автономное ядро, прежние роли, расчёт и восстановление |
| Схемы | Ajv 8.21.0, Go 1.27.5, `jsonschema/v6` 6.0.3 | `pnpm events:check`, `pnpm test:go:contracts`, `pnpm test:go:race`. Общие [примеры](../../libs/contracts/events/v1/examples), версии больше 2⁵³, запрет закрытых полей |
| Доставка | Apache Kafka 4.2.1 KRaft, `@platformatic/kafka` 2.24.0, Docker Desktop 29.5.3 | `node tests/support/broker.cjs` и вариант с аргументом `3`: 12 топиков, отдельные права и проверка конфигурации с RF/ISR 1/1 и 3/2. Три брокера находятся на одном хосте |
| Аналитика | Go 1.27.5, `franz-go` 1.22.5, `clickhouse-go/v2` 2.53.0, ClickHouse 26.8 Alpine | [Зависимости](../../apps/analytics/go.mod) и [образ](../../infra/analytics.yml). `pnpm test:analytics`: повторная доставка, миграции, бюджет HTTP и контрольная сверка. Новая группа и отдельная база на поколение |
| Поиск | OpenSearch 3.5.0, `@opensearch-project/opensearch` 3.10.0, `lossless-json` 4.3.4 | [Клиент](../../apps/search/src/infrastructure/opensearch/client.ts), TLS и роли, версия `9223372036854775807`, смена alias, повтор страницы и [контроль качества](performance.md#search) |
| Обновление | PostgreSQL 18, история миграций до `0013` включительно | [Процесс записи с прежним путём](../../tests/support/legacy-trades.cjs), затем `0014`–`0016` и [два импорта](../../tests/integration/events/archive.test.cjs). Проверка моделирует старую схему и данные; бинарная сборка v2 отдельно не развёртывалась |

Протокол SASL/PLAIN на изолированной сети Compose не шифрует трафик. Такой профиль предназначен только для локальных синтетических данных.
