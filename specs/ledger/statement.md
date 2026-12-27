# Выгрузить выписку

Владелец компании · [REP-01](../../docs/TRACEABILITY.md#rep-01), [AUTH-01](../../docs/TRACEABILITY.md#auth-01), [FIN-02](../../docs/TRACEABILITY.md#fin-02) · [Права](../organizations/membership.md#access) · [Движение средств](reservations.md#money) · [Фильтры и экспорт](../../docs/API.md#http)

Выбрать период [контрольного раунда](settlement.md). У продавца из строки `SETTLE` открыть сделку на 110 000 ₽ и сверить идентификатор операции с выпиской. У проигравшего Б по этому лоту видны `HOLD` и `RELEASE`, списания за покупку нет. Сумма продаж совпадает со [сводкой](../reporting/summary.md).

Сопоставить строки CSV с выпиской за тот же период: порядок, идентификаторы, счета, суммы со знаком и время совпадают. При переходе между страницами нет пропусков. Повторить курсор первой страницы с новым фильтром `HOLD`: ответ `400`.

Трейдер видит остаток, но запрос [выписки владельца](../../tests/integration/contracts/http.test.cjs#L203) возвращает `403`. При [подстановке компании без членства](../../tests/integration/contracts/http.test.cjs#L103) ни выписка, ни CSV не раскрывают чужие данные.

[Выборка проводок](../../libs/backend/ledger/src/infrastructure/queries/wallet-queries.ts#L45) · [Проверка CSV и курсора](../../tests/integration/reporting/reports.test.cjs#L73) · [Карта сценариев](../README.md)
