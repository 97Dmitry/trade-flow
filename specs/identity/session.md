# Войти и завершить сеанс

Пользователь · [AUTH-04](../../docs/TRACEABILITY.md#auth-04) · [Защита сеанса](#session) · [Доступ от имени компании](../organizations/membership.md#access)

<a id="session"></a>

## Учётная запись и сеанс

При регистрации пользователь задаёт email и пароль. База гарантирует уникальность нормализованного адреса. Пароли обрабатываются [Argon2id](../../libs/backend/identity/src/infrastructure/password-hasher.ts) с явно заданными параметрами. Стоимость вычисления проверяется на целевом стенде. По ответу на неудачный вход нельзя отличить неизвестный адрес от неверного пароля.

При входе сервер выдаёт новый случайный токен и отзывает предыдущий. В [хранилище сеансов](../../libs/backend/identity/src/infrastructure/session-store.ts) остаётся только хеш токена. Сеанс действует 12 часов. [Cookie](../../apps/api/src/http/auth/cookie.ts) ограничена текущим хостом: `Path=/`, `HttpOnly`, `SameSite=Lax`, без `Domain`. Для HTTPS обязателен `Secure`. Исключение действует только в режиме `demo`, когда все разрешённые адреса используют HTTP и хост `localhost` или `127.0.0.1`.

Вход и регистрация принимают JSON с разрешённым `Origin`. Для изменений в открытом сеансе [API проверяет](../../apps/api/src/http/access/request.guard.ts#L44) также `X-CSRF-Token` из этого сеанса. Пустой и посторонний `Origin` запрещены. [Настройки CORS для HTTP и Socket.IO](../../apps/api/src/bootstrap/configure-http.ts#L34) ограничивают запросы с cookie списком `ALLOWED_ORIGINS`. Токены входа и приглашений не попадают в логи. Ограничения частоты и формат отказа описаны в [HTTP API](../../docs/API.md#http).

## Проверка двух вкладок

Войти и открыть профиль во второй вкладке того же браузера. Обе вкладки видят одного пользователя. После [выхода](../../libs/backend/identity/src/application/sign-out.ts) в первой вкладке приватные подписки закрываются. Запрос профиля и попытка создать компанию с прежней cookie возвращают `401` в обеих вкладках.

Отдельно проверить [истечение сеанса](../../libs/backend/identity/src/infrastructure/session-store.ts#L52) без выхода: через 12 часов прежняя cookie больше не даёт доступа к профилю. При действующем сеансе попытка создать компанию без CSRF-токена или с посторонним `Origin` даёт `403`. Компания не появляется, токены не попадают в журнал.

[Тест выхода и отключения подписки](../../tests/integration/identity/access.test.cjs#L66) · [Проверки HTTP](../../tests/integration/contracts/http.test.cjs#L77) · [Отзыв членства](../organizations/membership.md) · [Карта сценариев](../README.md)

Рекомендации OWASP: [сеансы](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), [CSRF](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html), [пароли](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
