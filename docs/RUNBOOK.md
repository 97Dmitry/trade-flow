# Локальный стенд

[Обзор](../README.md) · [Контрольный раунд](walkthroughs/demo.md) · [Процессы и сеть](diagrams/containers.md) · [Проверки](TESTING.md)

Для событий: [растёт очередь](runbooks/kafka-backlog.md) · [сигнал ленты запаздывает](runbooks/notification-delay.md) · [карантин и адресное восстановление](runbooks/quarantine-and-redrive.md) · [проверенные версии](evidence/compatibility.md).

Для отчётов: [сверка, переключение и откат аналитики](runbooks/analytics-rebuild.md). `TF_STACK=gatean PROXY_PORT=28102 pnpm stack:up analytics` создаёт отдельный локальный проект. Используйте то же имя при `stack:status` и `stack:down`. Сохраните приватный `.env.tf-stack-gatean` с идентификатором проекта и учётными данными. Остановка сохраняет тома.

Для каталога: [отставание, переиндексация и откат](runbooks/search-reindex.md). Профиль `search` включает Kafka и OpenSearch, `full` добавляет ClickHouse и аналитические процессы. Храните закрытый каталог `.env.tf-stack-<имя>.pki` вместе с файлом стенда. Прежний стек без расширений остаётся доступен отдельно.

Для Kubernetes: [подготовить отдельный кластер](../deploy/README.md) · [выпуск остановился на миграции или перестал отвечать](runbooks/cluster-rollback.md).

Для демонстрации на Linux или WSL2 достаточно локального Docker с Compose v2. Приложения, PostgreSQL и Redis запускаются в контейнерах. Перед стартом проверьте [конфигурацию](../compose.yaml) командой `docker compose config --quiet`. Стенд использует учебные пароли и предназначен для одного разработчика. Не открывайте его для внешнего доступа.

```sh
docker compose up --build -d --wait
docker compose ps -a
curl -i http://127.0.0.1:8080/api/v1/health/live
curl -i http://127.0.0.1:8080/api/v1/health/ready
```

После готовности PostgreSQL `migrate` должен завершиться с кодом 0. В штатном режиме оба запроса возвращают 200. По умолчанию наружу опубликован только `127.0.0.1:8080`. Если порт занят, задайте `PROXY_PORT` в окружении и используйте тот же порт в браузере и при проверке доступности.

| Симптом | Диагностика | Действие |
| --- | --- | --- |
| Запуск прерван до старта API | `docker compose logs --tail 50 migrate` | Уточнить имя проблемного файла, сохранить том и проверить версию схемы |
| `live` 200, `ready` 503 | `docker compose ps postgres` | Проверить доступность PostgreSQL и повторить readiness |
| Прокси отвечает 502 | `docker compose logs --tail 50 api web proxy` | Проверить, какой процесс завершился, и устранить причину |
| Цена в браузере устарела | `docker compose ps redis` | Сверить снимок из API и состояние очереди; не отправлять новую ставку с другим ключом вслепую |

<a id="reconciliation"></a>

Если возраст последней сверки растёт или видны `LEDGER_MISMATCH` и `LEDGER_SCAN_FAILED`, проверьте `docker compose logs --tail 100 worker` и выполните `docker compose run --rm --no-deps tools ledger:check`. Проверьте число обработанных кошельков и лотов: на пустом наборе тоже может быть ноль расхождений. Полные критерии — [FIN-01…06](../specs/acceptance.md#fin-01).

Пока один worker читает долгий снимок, остальные пропускают минуту с причиной `busy`. После фиксации причина пропуска — `completed`. При ошибке чтения сравните доступность БД и свободные подключения. При обнаружении расхождения остановите операции и сохраните копию. [Откат планировщика](decisions/0006-ledger-schedule.md) требует остановки всех worker до запуска одного прежнего. Возвращайте нагрузку только после нулевой ручной сверки и появления новой чистой плановой записи. В изолированном тесте с изменённым на копейку остатком обе реплики показали два нарушения FIN-02.

Остановка: `docker compose down`. При `SIGTERM` worker прекращает брать новые задачи и закрывает соединения. Именованный том сохраняется. Для повторяемого холодного старта используйте `pnpm test:smoke`: команда создаёт отдельный проект, временно останавливает его PostgreSQL и убирает ресурсы этого прогона.

<a id="development"></a>

## Разработка

В Linux или WSL2 выполните `pnpm install --frozen-lockfile` и `pnpm dev`. Точка входа — `http://127.0.0.1:3000`, API слушает `127.0.0.1:3001`. Для HTTP и Socket.IO используйте один адрес браузера на порту 3000. Отдельный проект `tradeflow_dev` хранит PostgreSQL в собственном томе. Изменения TypeScript автоматически пересобираются; после добавления миграции перезапустите `pnpm dev`. Для остановки нажмите Ctrl+C. `pnpm test:dev` проверяет запуск с одноразовой БД.

В Docker роли мигратора и приложения разделены: `tradeflow` выполняет миграции, `tradeflow_app` обслуживает приложение. Параметры [`.env.example`](../.env.example) выбирайте до создания тома. Конфигурация проверяется при старте. Повторный запуск мигратора не меняет пароль уже существующей роли.

<a id="backup"></a>

## Резервная копия

Для локального стенда выберите новый путь вне каталога проекта. Дамп содержит адреса пользователей и данные сессий. Не добавляйте его в репозиторий или отчёт CI. Для точного сравнения остановите приём команд и расчёт, не запускайте другие команды записи. Сохраните результат сверки до копирования:

```sh
umask 077
backup="$(mktemp "$HOME/tradeflow-XXXXXXXX.dump")"
docker compose stop proxy api worker
docker compose run --rm --no-deps -T tools ledger:check > "$backup.check.json"
docker compose exec -T postgres pg_dump -Fc -U tradeflow tradeflow > "$backup"
docker compose exec -T postgres pg_restore --list < "$backup"
docker compose up -d --wait
```

Проверяйте код возврата каждой команды. При ошибке создания архива верните локальный стенд в работу последней командой. Для проверки содержимого создайте отдельный проект с новым PostgreSQL той же версии. Используйте пустую базу и убедитесь, что приложение к ней не подключено. Восстановите архив через `pg_restore --single-transaction --no-owner --no-acl` от владельца копии. Запустите `ledger:check` с `DATABASE_URL` этой копии. Сопоставьте количество кошельков, лотов и ошибки FIN с `$backup.check.json`. При расхождении остановите проверку, не переключайте приложение.

Эту процедуру автоматизирует [сценарий восстановления](../scripts/restore.mjs) на синтетическом наборе. `pnpm test:smoke` создаёт собственный дамп в памяти, восстанавливает его в контейнер `restore` и проверяет, что контролируемая ошибка обнаруживается только в копии. Команда не читает пользовательские архивы. [Критерии и результаты OPS-01](TRACEABILITY.md#ops-01).

<a id="diagnostics"></a>

## Диагностика

Если недоступен PostgreSQL, `ready` возвращает 503. При отказе Redis поле `redis` показывает `degraded`: HTTP и расчёт продолжают работать, [доставка сигналов](../specs/realtime/delivery.md) отстаёт.

В JSON-логах API найдите `requestId`, операцию, длительность, результат и код ошибки. Связать запрос с аудитом и событием worker помогает `correlationId`. В отчёты не включайте пароль, cookie, токены и полные тела запросов. У метрик Prometheus исключайте из меток идентификаторы пользователя, лота и запроса.

По умолчанию трассировка выключена. Для локальной диагностики задайте `GRAFANA_PASSWORD` и `METRICS_TOKEN` случайными строками, затем запустите:

```sh
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://jaeger:4318/v1/traces docker compose --profile observability up -d --wait
```

В [Grafana](http://127.0.0.1:3300/d/tradeflow) войдите как `admin`. При повторном запуске используется пароль из сохранённого тома. Интервал панели — последние 15 минут. Сопоставьте задержки HTTP и ставок, причины отказов, повторы транзакций, ожидания блокировок и число активных подключений. Для проверки всего профиля в одноразовом окружении выполните `pnpm test:observability`.

| Симптом | Что проверить сначала |
| --- | --- |
| Ставка проходит медленно | Сравните `tf_http_seconds`, `tf_bid_seconds` и `tf_auction_lock_seconds`. В логах API найдите `requestId` из `X-Request-Id`. В Explore → Jaeger откройте `traceId` из той же строки. Успешная публикация оставит дочерние интервалы обработки outbox. При повторе команды сверьте `Idempotency-Replayed`. |
| Лот долго в расчёте | Проверьте `docker compose ps worker`, `docker compose logs --tail 50 worker`, `tf_worker_errors_total` и `tf_close_lag_seconds`. Гистограмма учитывает только завершившиеся транзакции. Недоступность Redis задерживает доставку, расчёт зависит от PostgreSQL. |
| Растёт возраст очереди | Сравните `tf_outbox_pending` и `tf_outbox_age_seconds` с полем `redis` в readiness. Не удаляйте события и не сбрасывайте аренду. После восстановления брокера дождитесь повторной отправки. |
| Сверка показывает расхождения | Остановите приём операций и worker, сохраните копию и журнал. Проверьте время последней успешной сверки `tf_reconciled_timestamp_seconds`, запустите `tools ledger:check` и локализуйте нарушение по FIN-ID. Не правьте остатки вручную; повторите диагностику на копии. |

У каждого worker свой снимок показателей БД: при нескольких экземплярах для длины очереди и расхождений берите максимум. Пропущенный сбор данных и нулевой счётчик различаются. Метрики доступны только внутри сети Compose с `Authorization: Bearer …`.

<a id="runner"></a>

## GitHub Actions: нет runner и steps

**Симптом.** `security` и `verify` завершаются за секунды. Сначала сопоставьте SHA, номер попытки и результаты обоих заданий. Пример диагностики [запуска № 2](https://github.com/97Dmitry/trade-flow/actions/runs/51908962906) для `42162f6`:

```sh
gh run list --repo 97Dmitry/trade-flow --commit 42162f64d4606ba0814ce2bdffb15c4ab3861984
gh run view 51908962906 --repo 97Dmitry/trade-flow --json headSha,attempt,status,conclusion,jobs
gh api repos/97Dmitry/trade-flow/actions/runs/51908962906/jobs --jq '.jobs[] | {id,runner_id,steps}'
gh api repos/97Dmitry/trade-flow/actions/runs/51908962906/artifacts --jq .total_count
gh api repos/97Dmitry/trade-flow/check-runs/160489550963/annotations
gh api repos/97Dmitry/trade-flow/check-runs/160489551207/annotations
```

На первой попытке оба `runner_id=0`, `steps=[]`, журналов и артефактов нет. В обеих аннотациях:

> The job was not started because recent account payments have failed or your spending limit needs to be increased. Please check the 'Billing & plans' section in your settings.

До назначения исполнителя даже шаг `always()` не выполняется. Владелец аккаунта проверяет платежи и лимит в **Billing & plans**. Сообщение не уточняет, какое из двух условий сработало. Сохраните обязательные проверки и повторите [их локально](TESTING.md). При отсутствии доступа к аннотациям причина остаётся неизвестной. Для другой ревизии получите её собственные run и job ID. Закрыть инцидент можно только после успешных обязательных заданий на публикуемом SHA.
