# Инженерная документация TradeFlow

[О проекте](../README.md) · [Правила и сценарии](../specs/README.md) · [Словарь торгов](../specs/glossary.md)

## Как проходит сделка

- [Демонстрационный раунд](walkthroughs/demo.md) — опубликовать лот, перебить цену, потерять связь и проверить расчёт в трёх профилях браузера.
- [Путь одной ставки](walkthroughs/place-bid.md) — проследить смену лидера от подтверждения покупателя до двух операций в журнале.
- [После COMMIT](walkthroughs/from-bid-to-projections.md) — найти уведомление, карточку и долю побед по той же ставке, проверить исход при потере ответа.
- [Критерии приёмки](../specs/acceptance.md) — найти ожидаемый результат. [Матрица](TRACEABILITY.md) связывает его с кодом, тестами и последним прогоном для этой версии.

## Как устроена система

- [Архитектура](ARCHITECTURE.md), [раунд core](diagrams/containers.md), [доставка и восстановление full](diagrams/containers.md#full), [торговые данные](diagrams/trading-data.md).
- [HTTP API](API.md), [доставка событий](../specs/realtime/delivery.md), [восстановление экрана](../specs/realtime/recovery.md).
- [Каталог событий](architecture/event-catalog.md) — какие факты и документы разрешено получать каждой проекции.
- [Архитектурные решения](ARCHITECTURE.md#decisions) и [планы рефакторинга A–H](../specs/refactor.md).

## Как проверить изменение

- [Замеры каталога](evidence/performance.md#search), [панель и трасса](RUNBOOK.md#signals), [стенды и профили](../deploy/README.md).
- [Остановка Kafka](runbooks/kafka-backlog.md), [неполная аналитика](runbooks/analytics-rebuild.md), [смена индекса](runbooks/search-reindex.md), [возврат выпуска](runbooks/cluster-rollback.md).

- [Оформление кода](CODE_STYLE.md) — логические блоки, имена, обработка ошибок и SQL в файлах и строках.
- [Запуск и диагностика](RUNBOOK.md) · [Тесты и CI](TESTING.md) · [Нагрузочные профили](PERFORMANCE.md).
- [Порядок изменения правила](../specs/README.md#change) · [Подтверждение приёмки](../specs/evidence.md) · [Журнал проверок](PROGRESS.md).
