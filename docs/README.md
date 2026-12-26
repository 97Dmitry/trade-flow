# Инженерная документация TradeFlow

[О проекте](../README.md) · [Правила и сценарии](../specs/README.md) · [Словарь торгов](../specs/glossary.md)

## Как проходит сделка

- [Демонстрационный раунд](walkthroughs/demo.md) — опубликовать лот, перебить цену, потерять связь и проверить расчёт в трёх профилях браузера.
- [Путь одной ставки](walkthroughs/place-bid.md) — проследить смену лидера от подтверждения покупателя до двух операций в журнале.
- [Критерии приёмки](../specs/acceptance.md) — найти ожидаемый результат. [Матрица](TRACEABILITY.md) связывает его с кодом, тестами и последним прогоном для этой версии.

## Как устроена система

- [Архитектура](ARCHITECTURE.md), [процессы и сеть](diagrams/containers.md), [торговые данные](diagrams/trading-data.md).
- [HTTP API](API.md), [доставка событий](../specs/realtime/delivery.md), [восстановление экрана](../specs/realtime/recovery.md).
- [Архитектурные решения](ARCHITECTURE.md#decisions) и [планы рефакторинга A–H](../specs/refactor.md).

## Как проверить изменение

- [Запуск и диагностика](RUNBOOK.md) · [Тесты и CI](TESTING.md) · [Нагрузочные профили](PERFORMANCE.md).
- [Порядок изменения правила](../specs/README.md#change) · [Подтверждение приёмки](../specs/evidence.md) · [Журнал проверок](PROGRESS.md).
