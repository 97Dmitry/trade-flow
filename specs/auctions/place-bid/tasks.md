# Проверки PlaceBid

Покупатель · [BID-03](../../../docs/TRACEABILITY.md#bid-03), [IDEM-01](../../../docs/TRACEABILITY.md#idem-01), [FAIL-01](../../../docs/TRACEABILITY.md#fail-01), [FIN-03](../../../docs/TRACEABILITY.md#fin-03) · [Правило ставки](spec.md#offer) · [Порядок блокировок](../../../docs/ARCHITECTURE.md#bid-transaction)

В первом столбце — место изменения, во втором — проверка. Статус по ID в последнем столбце зависит от [прогонов текущей версии](../../evidence.md). При изменении кода он может вернуться к «не подтверждено».

| Шаг и реализация | Как проверить | Результат по ID |
| --- | --- | --- |
| Проверить [право участия](../../../libs/backend/auction/src/application/place-bid/place-bid.handler.ts#L32) | [Сотруднику продавца отказано](../../../tests/integration/contracts/http.test.cjs#L226), ставка и резерв не появляются | [AUTH-03](../../../docs/TRACEABILITY.md#auth-03) |
| Проверить [цену](../../../libs/backend/auction/src/domain/policies/bidding.policy.ts) | [Цена с копейками](../../../tests/integration/auctions/races.test.cjs#L300) сохраняется точно, попытка ниже минимума отклоняется | [BID-01](../../../docs/TRACEABILITY.md#bid-01), [BID-02](../../../docs/TRACEABILITY.md#bid-02) |
| Определить [момент решения](../../../libs/backend/auction/src/application/place-bid/place-bid.handler.ts#L46) | [Ожидание кошелька](../../../tests/integration/auctions/races.test.cjs#L153) до дедлайна исключает ставку. Для принятой вовремя проверить [границы продления](../../../libs/backend/auction/test/trading.test.cjs#L120) | [RACE-04](../../../docs/TRACEABILITY.md#race-04), [LOT-03](../../../docs/TRACEABILITY.md#lot-03) |
| [Сменить лидера](../../../libs/backend/auction/src/application/place-bid/place-bid.handler.ts#L56) | После каждого [шага раунда](../../../tests/integration/auctions/golden.test.cjs#L158) сравнить остатки, резерв, срок и лидера с [примером](acceptance.md#bid-03) | [BID-03](../../../docs/TRACEABILITY.md#bid-03), [FIN-03](../../../docs/TRACEABILITY.md#fin-03) |
| [Заблокировать средства](../../../libs/backend/ledger/src/application/ledger-writer.ts) | В [двух гонках](../../../tests/integration/auctions/races.test.cjs#L13) проверить один `HOLD` при равной цене и один отказ при нехватке средств на два лота | [RACE-01](../../../docs/TRACEABILITY.md#race-01), [RACE-02](../../../docs/TRACEABILITY.md#race-02) |
| Проверить [атомарность](../../../libs/backend/auction/src/infrastructure/persistence/pg-auction-transaction.ts#L71) | [Прервать команду](../../../tests/integration/failures/transaction-rollback.test.cjs#L13) после `RELEASE` и отдельно после outbox до квитанции. С другого подключения сравнить деньги, версию, аудит, события и ключ с состоянием до вызова | [FAIL-01](../../../docs/TRACEABILITY.md#fail-01) |
| [Повторить запрос](../../../libs/backend/platform/src/idempotency/pg-idempotency-store.ts#L12) | [Квитанция прежняя](../../../tests/integration/auctions/golden.test.cjs#L139), [карточка](../../../tests/e2e/auction-round.mjs#L334) показывает свежую цену | [IDEM-01](../../../docs/TRACEABILITY.md#idem-01), [LIVE-01](../../../docs/TRACEABILITY.md#live-01) |

Быстрая проверка: `pnpm demo:proof` запускает [отдельный короткий раунд](../../../tests/demo/demo-proof.cjs#L11). Участник, чью ставку на 100 000 ₽ отклонили при равной цене, выигрывает за 105 000 ₽. В полном [BID-03](acceptance.md#golden) А успевает предложить 110 000 ₽. Для проверок из таблицы нужны `pnpm test`, `pnpm test:integration` и `pnpm test:e2e`.

[Методика запуска](../../../docs/TESTING.md) · [План и откат](plan.md) · [Сценарий](spec.md) · [Путь одной ставки](../../../docs/walkthroughs/place-bid.md)
