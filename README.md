# TradeFlow

TradeFlow — площадка оптовых аукционов, где компании покупают и продают партии товаров целиком. Пока ставка лидирует, её сумма зарезервирована на счёте покупателя; после закрытия торгов деньги получает продавец.

**[Путь одной ставки](docs/walkthroughs/place-bid.md)** · [Правила и сценарии](specs/README.md) · [Архитектура](docs/ARCHITECTURE.md) · [Документация](docs/README.md)

## Попробовать торги

Нужны Docker Compose и свободный порт `8080`. Из корня запустите стенд и создайте раунд:

```sh
docker compose up --build -d --wait
docker compose run --rm --no-deps tools demo:round
```

Откройте [TradeFlow](http://127.0.0.1:8080) в трёх профилях браузера. Команда напечатает адреса и пароль для входа. Продавец `seller` публикует черновик из раздела «Мои лоты». У покупателей `a` и `b` по 150 000 ₽. Подтвердите 100 000 ₽ от А, затем 105 000 ₽ от Б. У А снова доступны все деньги, у Б — 45 000 ₽. В [полном раунде](docs/walkthroughs/demo.md) А возвращает лидерство за 8 секунд до конца торгов.

```mermaid
flowchart LR
  Browser[Браузер] <--> Proxy[Nginx]
  Proxy -->|Страницы| Web[Next.js]
  Proxy <-->|HTTP и Socket.IO| API[NestJS API]
  Web -->|Данные для SSR| API
  API --> DB[(PostgreSQL)]
  Worker <-->|Сроки, сделки и outbox| DB
  Worker --> Redis --> API
  CLI -->|Миграции и сверка| DB
```

`docker compose down` останавливает стенд, сохраняя данные в локальном томе. Файл `.env` необязателен. Параметры портов, паролей и лимитов — в [примере окружения](.env.example).

### Один раунд глазами покупателя Б

| Б лидирует со ставкой 105 000 ₽ | А выигрывает за 110 000 ₽ |
| --- | --- |
| [![Торги и резерв покупателя](docs/screens/bidding.png)](docs/screens/bidding.png) | [![Итог торгов и история ставок](docs/screens/result.png)](docs/screens/result.png) |

Снимки из [браузерного сценария](tests/e2e/auction-round.mjs) на тестовых данных. Резерв Б вернулся в доступный остаток. На втором снимке со счёта Б также оплачена другая партия за 101,01 ₽.

## Быстрая проверка

С Node.js 26, pnpm 12.31.0 и локальным Docker:

```sh
pnpm install --frozen-lockfile
pnpm demo:proof
```

[Демонстрация](tests/demo/demo-proof.cjs) поднимает отдельные PostgreSQL и Redis. Две компании одновременно предлагают одну цену. Принимается одна ставка, повтор возвращает ту же квитанцию. Затем лидер меняется, две попытки закрытия дают одну сделку, а проверка сверяет остатки с проводками.

[Правила ставки](specs/auctions/place-bid/spec.md) · [Тест двух покупателей](tests/integration/auctions/races.test.cjs#L13) · [Все проверки](docs/TESTING.md) · [Запуск для разработки](docs/RUNBOOK.md#development)

Перед изменениями прочитайте [правила оформления кода и SQL](docs/CODE_STYLE.md).

## Kubernetes

Начните с `pnpm k8s:check` и `pnpm k8s:budget --profile core`. Команда `TF_KIND=demo pnpm k8s:up --profile core` создаёт стенд Helm на `http://127.0.0.1:18091`. Вместо `core` можно выбрать `events`, `analytics`, `search` или `full`. Для отдельного стенда под управлением Argo CD выполните `TF_KIND=gitdemo pnpm k8s:gitops --port 18092`. Указывайте `TF_KIND` нужного стенда при каждом вызове. [Требования, профили и остановка](deploy/README.md) · [Откат выпуска](docs/runbooks/cluster-rollback.md).

## Границы демо

Стенд рассчитан на локальную работу. Рубли виртуальные, платёжного провайдера и подтверждения почты нет. Не открывайте стенд для внешнего доступа. Для заполнения каталога другими лотами есть `docker compose run --rm --no-deps tools demo:catalog`.

[Критерии приёмки](specs/acceptance.md) · [Архитектурные решения](docs/ARCHITECTURE.md#decisions) · [Измерения](docs/PERFORMANCE.md) · [Эксплуатация](docs/RUNBOOK.md)
