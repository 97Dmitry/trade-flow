# Сверить расчёт по продаже

Продавец, покупатель и оператор · [FIN-01](../../docs/TRACEABILITY.md#fin-01), [FIN-02](../../docs/TRACEABILITY.md#fin-02), [FIN-03](../../docs/TRACEABILITY.md#fin-03), [FIN-04](../../docs/TRACEABILITY.md#fin-04), [FIN-06](../../docs/TRACEABILITY.md#fin-06), [FAIL-04](../../docs/TRACEABILITY.md#fail-04) · [Проводки](reservations.md#money) · [Закрытие торгов](../auctions/close-auction.md#closing)

Перед закрытием у А доступны 40 000 ₽, в резерве 110 000 ₽. После продажи у А всё ещё доступны 40 000 ₽. В журнале две строки `SETTLE`: −110 000 ₽ с резервного счёта А и +110 000 ₽ на доступный счёт продавца. У Б остались все 150 000 ₽. За весь [контрольный раунд](../auctions/place-bid/acceptance.md#golden) — восемь операций, шестнадцать проводок, одна сделка и ноль расхождений.

**Прерывание расчёта.** В [отдельном тесте](../../tests/integration/failures/publisher-crash.test.cjs#L93) остановка обработчика внутри `SETTLE` оставляет активный резерв без сделки. При повторном запуске остановка сразу после commit оставляет один `SETTLE`, одну сделку и погашенный резерв. Обе сверки проходят.

**Расхождение.** На [изолированной тестовой копии](../../tests/integration/ledger/reconciliation.test.cjs#L34) остаток отличается от журнала на копейку. Два запуска `ledger:check` подряд сообщают `FIN-02` и завершаются с кодом 1. Остаток не исправляется автоматически.

[Расчёт резерва](../../libs/backend/ledger/src/application/ledger-writer.ts#L69) · [Сверка](../../libs/backend/ledger/src/infrastructure/reconciliation/reconcile.ts) · [Выписка](statement.md) · [Карта сценариев](../README.md)
