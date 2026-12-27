# Путь одной ставки

[От ставки до проекций](from-bid-to-projections.md)

У компаний А и Б по 150 000 ₽. А лидирует со ставкой 100 000 ₽. На 40-й секунде Б подтверждает 105 000 ₽ — ровно на один шаг выше. До окончания ещё 80 секунд.

| Компания | Доступно до | Резерв до | Доступно после | Резерв после |
| --- | ---: | ---: | ---: | ---: |
| А | 50 000 ₽ | 100 000 ₽ | 150 000 ₽ | 0 ₽ |
| Б | 150 000 ₽ | 0 ₽ | 45 000 ₽ | 105 000 ₽ |
| Продавец | 0 ₽ | 0 ₽ | 0 ₽ | 0 ₽ |

Это [второй шаг контрольного раунда](../../fixtures/auction-golden.json#L47). Резерв остаётся на счетах покупателя: он ограничивает доступную сумму, продавец ещё ничего не получил. Если Б перебьют, деньги снова станут доступны Б. Только при продаже `SETTLE` переведёт деньги победителя продавцу.

## От подтверждения до commit

```mermaid
sequenceDiagram
    actor B as Б
    participant UI as React
    participant API as NestJS
    participant A as Аукцион
    participant L as Журнал
    participant PG as PostgreSQL
    participant W as Worker
    B->>UI: Подтвердить 105 000 ₽
    UI->>API: POST /auctions/:id/bids, ключ K, 10500000 коп.
    API->>A: PlaceBid
    A->>PG: BEGIN, членство, ключ K, лот
    A->>L: Заблокировать средства А и Б
    L->>PG: Кошельки по UUID, затем активный резерв
    A->>PG: Прочитать время после ожидания
    PG-->>A: Время БД
    A->>A: Цена, срок, новый лидер, версия
    A->>PG: INSERT ставки
    A->>L: Заменить резерв
    L->>PG: RELEASE А и HOLD Б
    A->>PG: Лот, аудит, outbox, уведомление, квитанция K
    A->>PG: COMMIT
    A-->>API: Квитанция со ставкой Б
    API--xUI: Ответ потерян
    W->>PG: Выбрать события из outbox
    PG-->>W: Зафиксированные события
    UI->>API: Та же команда и ключ K
    API->>A: PlaceBid
    A->>PG: Проверить членство, ключ K и отпечаток
    PG-->>A: Сохранённая квитанция
    A-->>API: Исходный результат
    API-->>UI: Исходный bidId
```

1. [Форма](../../apps/web/src/features/place-bid/ui/bid-form.tsx) получает сумму в рублях. [Намерение](../../apps/web/src/features/place-bid/model/bid-intent.ts) связывает команду с пользователем, компанией и лотом. [Клиент](../../apps/web/src/features/place-bid/api/place-bid.ts) передаёт копейки строкой, заголовок компании, CSRF и ключ.
2. [Контроллер](../../apps/api/src/http/auctions/bids.controller.ts) передаёт команду [PlaceBidHandler](../../libs/backend/auction/src/application/place-bid/place-bid.handler.ts). [Транзакционный адаптер](../../libs/backend/auction/src/infrastructure/persistence/pg-auction-transaction.ts) проверяет членство и роль до обращения к [ключу](../../libs/backend/platform/src/idempotency/pg-idempotency-store.ts). Повтор после отзыва прав не даёт прочитать старый результат.
3. [Репозиторий](../../libs/backend/auction/src/infrastructure/persistence/pg-auction.repository.ts) блокирует лот. [Журнал](../../libs/backend/ledger/src/application/ledger-writer.ts) блокирует кошельки в едином порядке и проверяет резерв. Время берётся у PostgreSQL после ожидания: запрос мог прийти до дедлайна и дождаться блокировки уже после него.
4. [Агрегат](../../libs/backend/auction/src/domain/auction.aggregate.ts) применяет [правило ставки](../../libs/backend/auction/src/domain/policies/bidding.policy.ts) и [правило продления](../../libs/backend/auction/src/domain/policies/extension.policy.ts). В нашем примере срок остаётся на 120-й секунде. Затем проверяется доступная сумма Б.
5. `replaceHold` создаёт [две операции](../../libs/backend/ledger/src/domain/posting.ts) по две проводки каждая. `RELEASE` у А: `HELD −10000000`, `AVAILABLE +10000000` копеек. `HOLD` у Б: `AVAILABLE −10500000`, `HELD +10500000` копеек. [SQL журнала](../../libs/backend/ledger/src/infrastructure/persistence/pg-journal.ts) применяет обе стороны каждой операции. Сумма каждой пары равна нулю.
6. Лот получает нового лидера и одну новую версию. Аудит, запись в [outbox](../../libs/backend/platform/src/outbox/pg-outbox.ts), уведомление перебитому участнику и квитанция сохраняются до `COMMIT`. После него другие соединения могут наблюдать результат. При техническом сбое откатываются все изменения, включая ключ.

## Когда ответ потерян

Клиент повторяет прежнее тело с тем же ключом. Сервер возвращает исходный `bidId` с `Idempotency-Replayed`, повторного списания или резерва нет. За это время А мог поставить 110 000 ₽. Квитанция подтверждает ставку Б, а текущего лидера клиент узнаёт из [свежего снимка](../../specs/realtime/recovery.md). Сигнал Socket.IO служит поводом запросить этот снимок. Повтор команды не зависит от того, успел ли worker опубликовать событие.

## Проверить локально

Из корня после `pnpm install --frozen-lockfile` при работающем Docker выполните `pnpm demo:proof`. [Демонстрация](../../tests/demo/demo-proof.cjs) использует отдельные контейнеры, конкурентные команды и сверку. Для полного сценария — `pnpm test:integration`.

- [BID-03 и повтор](../../tests/integration/auctions/golden.test.cjs#L202) · [Равная цена и конкуренция за резерв](../../tests/integration/auctions/races.test.cjs#L13)
- [Откат после RELEASE и после outbox](../../tests/integration/failures/transaction-rollback.test.cjs) · [критерии приёмки](../../specs/auctions/place-bid/acceptance.md)
- [Контракт транзакции](../ARCHITECTURE.md#bid-transaction) · [Владение резервом](../decisions/0003-auction-ledger.md) · [Доставка](../decisions/0004-event-delivery.md) · [Организация во вкладке](../decisions/0005-organization-ssr.md)

[Открыть стенд](../../README.md) · [Проверки и результаты по шагам](../../specs/auctions/place-bid/tasks.md)
