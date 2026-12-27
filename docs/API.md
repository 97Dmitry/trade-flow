# HTTP API TradeFlow

[OpenAPI](../libs/contracts/openapi.json) · [Генерация контракта](../scripts/contract.mjs) · [Права на маршруты](../apps/api/src/http/access/route-access.ts) · [Инженерная документация](README.md)

<a id="http"></a>

## Доступ и форматы

Базовый путь — `/api/v1`. Параметры, обязательные заголовки и схемы ответов каждой операции определены в OpenAPI. Изменения контракта проверяются командой `pnpm api:check`.

- **Сеанс.** Приватные запросы требуют [действующей cookie](../specs/identity/session.md#session). Изменения проходят проверку `Origin` и, для авторизованного пользователя, `X-CSRF-Token`. Ответы с персональными данными исключены из общего кеша.
- **Компания.** `X-Organization-Id` содержит UUID компании. Войти, получить свой профиль и список членств, создать компанию или принять приглашение можно до выбора компании. Для остальных бизнес-операций действуют [права по ролям](../specs/organizations/membership.md#access). Сделку могут читать её стороны, ID операции журнала видит только владелец.
- **Данные.** Для тела запроса используется JSON до 64 КиБ. Неизвестные поля отклоняются. [Суммы](../specs/glossary.md#units) передаются строками копеек, даты — в UTC. Описания лотов отображаются как обычный текст. Сервер возвращает только разрешённые поля представления.
- **Списки.** Страница содержит `items` и `nextCursor`. Для запросов с `limit` по умолчанию выдаётся 25 строк, максимум 100. У сортировки есть дополнительный ключ для равных значений. Курсор связан с фильтрами. После изменения фильтра или порядка лотов в [каталоге](../specs/auctions/catalog.md) следует запросить первую страницу заново.
- **Экспорт.** [Выписка](../specs/ledger/statement.md) и [сводка](../specs/reporting/summary.md) в CSV подчиняются тем же ограничениям доступа и периода, что и JSON. Кавычки и потенциальные формулы в текстовых полях экранируются.
- **Аналитика.** [Четыре запроса владельца](../specs/analytics/company-reports.md) проходят через NestJS. [Служебный контракт](../libs/contracts/internal/analytics.openapi.yaml) доступен внутри стенда. Вместо пользовательской cookie сервис получает короткоживущий токен с разрешённой операцией, пользователем, компанией и поколением. Перед выдачей [контроллер](../apps/api/src/http/analytics/analytics.controller.ts) повторно проверяет сессию и роль. При недоступности проекции используйте оперативную сводку.
- **Частота.** На локальном стенде начальные лимиты — 10 попыток входа в минуту на IP и 30 запросов ставки в минуту на пользователя. Параметры — `LOGIN_LIMIT` и `BID_LIMIT`. Прокси ограничивает вход. При недоступности Redis остаётся [счётчик процесса API](../apps/api/src/http/access/rate-limit.guard.ts#L26).

## Пример: перебить 100 000 ₽

Компания Б подтверждает 105 000 ₽. Ниже пример [запроса ставки](../libs/contracts/openapi.json#L2064) с заполнителями в угловых скобках. Браузер отправляет `Origin` и cookie действующего сеанса.

```http
POST /api/v1/auctions/018f918a-d532-7500-8901-92fbdc8759b4/bids HTTP/1.1
Content-Type: application/json
X-Organization-Id: <UUID компании Б>
X-CSRF-Token: <токен сеанса>
Idempotency-Key: <UUID намерения>

{"amountMinor":"10500000"}
```

При успехе `201` возвращает [квитанцию](../libs/backend/auction/src/application/place-bid/place-bid.handler.ts#L86). В этом примере шаг равен 5 000 ₽, до окончания остаётся 80 секунд.

```json
{
  "auctionId": "018f918a-d532-7500-8901-92fbdc8759b4",
  "bidId": "aea8aa87-918a-4dad-9fe2-344e62504158",
  "amountMinor": "10500000",
  "ordinal": 2,
  "version": 5,
  "acceptedAt": "2026-12-23T12:00:40.000Z",
  "endsAt": "2026-12-23T12:02:00.000Z",
  "nextMinAmountMinor": "11000000"
}
```

Следующий покупатель подтверждает 108 000 ₽. До [нового минимума](../specs/auctions/place-bid/spec.md#offer) не хватает 2 000 ₽. Ответ `409`:

```json
{
  "code": "BID_TOO_LOW",
  "message": "Ставка ниже минимума",
  "details": { "version": 5, "nextMinAmountMinor": "11000000" },
  "requestId": "a9391fe3-969d-4fd4-acf7-1200fc066b9a"
}
```

<a id="replay"></a>

## Повтор команды после потери ответа

Для [команд лота](../libs/backend/auction/src/infrastructure/persistence/command-receipt.ts) `Idempotency-Key` — UUID одного подтверждённого намерения. Он обязателен при создании, публикации, отмене и ставке. Для `PATCH` черновика ключ необязателен. Квитанции ставок хранятся бессрочно, остальных команд лота с ключом — не менее 24 часов.

1. После таймаута клиент повторяет исходный метод, путь, тело и ключ в том же контексте. Новая сумма, версия или причина отмены требуют нового подтверждения и ключа. По истечении срока защиты [продавец перечитывает лот](../specs/auctions/lifecycle.md#retry).
2. Сервер заново проверяет доступ. [Ключ](../libs/backend/platform/src/idempotency/pg-idempotency-store.ts#L33) уникален в пределах `(org_id, actor_id, operation)`. Отпечаток включает метод, нормализованный путь с ID объекта и каноническое проверенное тело. Конкурирующий запрос ждёт завершения первого. Изменение тела или лота с тем же ключом в этой области даёт `409 IDEMPOTENCY_CONFLICT`.
3. Успех или окончательный [бизнес-отказ](../apps/api/src/http/auctions/auction-receipt.ts) сохраняется в транзакции. При повторе сервер возвращает исходные статус и тело до новой проверки изменяемого состояния лота. Заголовок `Idempotency-Replayed: true` отличает повтор. `X-Request-Id` относится к текущему запросу, `requestId` в сохранённом отказе остаётся прежним.
4. Ошибка формата, отказ в аутентификации, `429` и `5xx` не закрепляют результат. Технический сбой внутри [транзакции](ARCHITECTURE.md#bid-transaction) откатывает и ключ. После временного сбоя клиент использует прежний ключ.

Даже успешная квитанция может описывать уже перебитую ставку. [Пример повтора](../specs/auctions/place-bid/acceptance.md#replay) показывает, почему актуальное лидерство определяет [снимок карточки](../specs/realtime/recovery.md#recovery).

## Ошибки

Клиент выбирает действие по `code`. Текст `message` предназначен для пользователя. `details` зависит от отказа. Для диагностики служит `requestId`.

| HTTP | Основные коды |
| --- | --- |
| 400 | `VALIDATION_ERROR`, `MISSING_IDEMPOTENCY_KEY`, `INVALID_IDEMPOTENCY_KEY`, `INVALID_CURSOR` |
| 401, 403, 404 | `UNAUTHENTICATED`, `FORBIDDEN`, `OWN_AUCTION`, `CSRF_INVALID`, `NOT_FOUND` |
| 409 | `VERSION_CONFLICT`, `IDEMPOTENCY_CONFLICT`, `NOT_STARTED`, `BIDDING_CLOSED`, `ALREADY_LEADING`, `BID_TOO_LOW`, `HAS_BIDS`, `INVALID_TRANSITION`, `PRICE_LIMIT_REACHED` |
| 422 | `INSUFFICIENT_FUNDS`, `INVALID_SCHEDULE`, `EXPORT_TOO_LARGE` |
| 429 | `RATE_LIMITED` с `Retry-After` в ответе API |
| 500, 503 | `INTERNAL_ERROR`, `RETRYABLE` |

[Формат ошибок](../apps/api/src/http/common/http-exception.filter.ts) · [Проверки HTTP](../tests/integration/contracts/http.test.cjs) · [Путь одной ставки](walkthroughs/place-bid.md)
