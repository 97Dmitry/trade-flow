const backend = "libs/backend";
const domain = `${backend}/auction/src/domain`;
const aggregate = `${domain}/auction.aggregate.ts`;
const handlers = `${backend}/auction/src/application`;
const bid = `${handlers}/place-bid/place-bid.handler.ts`;
const close = `${handlers}/close-auction/close-auction.handler.ts`;
const replay = `${backend}/platform/src/idempotency/pg-idempotency-store.ts`;
const ledger = `${backend}/ledger/src`;
const persistence = `${ledger}/infrastructure/persistence`;
const web = "apps/web/src";
const details = `${web}/views/auction-details/model`;

const integration = (file, name) => [
  `tests/integration/${file}.test.cjs`,
  name,
  "pnpm test:integration",
];
const race = (name) => integration("auctions/races", name);
const http = integration("contracts/http", "run");
const finance = integration("ledger/reconciliation", "main");
const golden = integration("auctions/golden", "main");
const rollback = integration("failures/transaction-rollback", "rollback");
const notification = (name) => [
  "tests/integration/notifications/notifications.test.cjs",
  name,
  "pnpm test:notifications",
];
const browser = ["tests/e2e/auction-round.mjs", "exercise", "pnpm test:e2e"];
const session = (name) => ["tests/e2e/session-context.mjs", name, "pnpm test:e2e"];
const visibleAmounts = ["tests/e2e/auction-round.mjs", "fits", "pnpm test:e2e"];
const unit = (file, title) => [`apps/web/test/${file}.test.mjs`, title, "pnpm test"];
const architecture = (file, title) => [
  `tests/architecture/${file}.test.mjs`,
  title,
  "pnpm arch:check",
];

// Одна запись на правило; все указанные проверки нужны для подтверждения.
export const registry = [
  [
    "FIN-01",
    `${ledger}/domain/posting.ts`,
    "Posting",
    finance,
    integration("ledger/posting", "checkPosting"),
    ["tests/integration/database/role.test.cjs", "verify", "pnpm test:smoke"],
  ],
  ["FIN-02", `${persistence}/pg-journal.ts`, "PostgresJournal.append", golden, finance],
  ["FIN-03", `${ledger}/domain/hold.ts`, "verifyHold", golden, rollback],
  ["FIN-04", close, "CloseAuctionHandler.closeNext", golden],
  ["FIN-05", replay, "PgIdempotencyStore.execute", golden],
  ["FIN-06", `${ledger}/infrastructure/reconciliation/reconcile.ts`, "reconcile", finance],
  [
    "AUTH-01",
    "apps/api/src/http/access/request.guard.ts",
    "RequestGuard.canActivate",
    http,
    session("verifyReportAccess"),
    session("revokeOnFocus"),
  ],
  [
    "AUTH-02",
    `${backend}/organization/src/application/accept-invitation.ts`,
    "acceptInvitation",
    http,
    integration("identity/invitations", "checkInvitations"),
    integration("identity/access", "checkAccess"),
    session("revokeOnFocus"),
  ],
  ["AUTH-03", bid, "PlaceBidHandler.accept", http],
  [
    "AUTH-04",
    `${backend}/identity/src/application/resolve-session.ts`,
    "ResolveSession.execute",
    http,
    session("verifySessionContext"),
  ],
  ["LOT-01", aggregate, "AuctionAggregate.publish", golden],
  ["LOT-02", `${domain}/auction-phase.ts`, "phaseAt", golden],
  [
    "LOT-03",
    `${domain}/policies/extension.policy.ts`,
    "extendedDeadline",
    [
      `${backend}/auction/test/trading.test.cjs`,
      "LOT-03: 31, 30, 8 секунд и жёсткая граница",
      "pnpm test",
    ],
  ],
  ["BID-01", `${domain}/value-objects/price.ts`, "Price.parse", race("boundaries")],
  ["BID-02", aggregate, "AuctionAggregate.placeBid", race("boundaries")],
  ["BID-03", bid, "PlaceBidHandler.accept", golden],
  ["IDEM-01", replay, "PgIdempotencyStore.execute", golden, rollback, browser],
  ["IDEM-02", replay, "PgIdempotencyStore.execute", race("boundaries")],
  ["RACE-01", `${domain}/policies/bidding.policy.ts`, "checkOffer", race("wallets")],
  [
    "RACE-02",
    `${ledger}/application/ledger-writer.ts`,
    "TransactionLedger.lockForBid",
    race("wallets"),
  ],
  [
    "RACE-03",
    `${persistence}/pg-wallet.repository.ts`,
    "PgWalletRepository.lockWallets",
    race("cross"),
  ],
  ["RACE-04", bid, "PlaceBidHandler.accept", race("waitPastDeadline")],
  ["RACE-05", close, "CloseAuctionHandler.closeNext", race("closing")],
  ["RACE-06", aggregate, "AuctionAggregate.cancel", race("cancel")],
  ["FAIL-01", bid, "PlaceBidHandler.accept", golden, rollback],
  [
    "FAIL-02",
    close,
    "CloseAuctionHandler.closeNext",
    integration("failures/restart-worker", "restartWorker"),
  ],
  [
    "FAIL-03",
    `${backend}/platform/src/outbox/publish-batch.ts`,
    "OutboxPublisher.publishBatch",
    integration("failures/publisher-crash", "recover"),
  ],
  [
    "FAIL-04",
    close,
    "CloseAuctionHandler.closeNext",
    integration("failures/publisher-crash", "outage"),
  ],
  ["LIVE-01", `${details}/use-trading-session.ts`, "useTradingSession", browser],
  ["LIVE-02", `${details}/refresh-scheduler.ts`, "createRefreshScheduler", browser],
  ["LIVE-03", `${web}/features/place-bid/ui/bid-form.tsx`, "BidForm", browser],
  [
    "UI-01",
    `${web}/features/place-bid/ui/confirm-bid-dialog.tsx`,
    "ConfirmBidDialog",
    browser,
    visibleAmounts,
  ],
  [
    "REP-01",
    `${backend}/reporting/src/infrastructure/pg-summary-reader.ts`,
    "PgSummaryReader.summary",
    integration("reporting/reports", "reports"),
  ],
  [
    "OPS-01",
    "apps/cli/src/commands/ledger-check.ts",
    "checkLedger",
    ["scripts/restore.mjs", "verifyRestore", "pnpm test:smoke"],
  ],
  [
    "BASE-01",
    ".github/workflows/ci.yml",
    "line:verify:",
    architecture(
      "delivery",
      "BASE-01: цепочки security и verify, исходный SHA и отдельный статус GitHub",
    ),
  ],
  [
    "BASE-02",
    "apps/web/app/_providers/page-context.tsx",
    "companyPage",
    session("verifyReportAccess"),
  ],
  [
    "BASE-03",
    `${web}/shared/api/client.ts`,
    "browserSession",
    session("verifyReportAccess"),
    session("revokeOnFocus"),
    session("verifySessionContext"),
    unit(
      "session-focus",
      "BASE-03: неизвестный 403 скрывает данные до проверки и отменяет запоздалый ответ",
    ),
    unit(
      "session-access",
      "BASE-03: отказ операции не сбрасывает другую компанию и не перезагружает вкладку",
    ),
  ],
  ["BASE-04", `${web}/shared/ui/training-notice.tsx`, "TrainingNotice", visibleAmounts, browser],
  [
    "BASE-05",
    `${ledger}/infrastructure/reconciliation/schedule.ts`,
    "reconcileScheduled",
    integration("ledger/schedule", "verifySchedule"),
    finance,
  ],
  [
    "BASE-06",
    "tools/architecture/projects.mjs",
    "validateProjects",
    architecture(
      "nx-graph",
      "BASE-06: коллизия, незарегистрированный проект, утечка адаптера и клиент брокера",
    ),
    architecture(
      "go-project",
      "BASE-06: go list проверяет внутренний граф и зависимость от схем без npm-пакета",
    ),
    architecture(
      "nx-graph",
      "свежий граф Nx: все проекты, теги и зависимости, включая web → contracts",
    ),
  ],
  [
    "BASE-07",
    "scripts/lib/docs-matrix.mjs",
    "matrix",
    architecture(
      "docs",
      "BASE-07: R17 и R18 читаются как история 34 ID, текущая сборка независима",
    ),
    architecture(
      "docs",
      "BASE-07: KUBE и конфигурация требуют уникального адреса и исполняемого теста",
    ),
    architecture("docs", "BASE-07: метод Go, receiver и подтест разрешаются по AST"),
    architecture(
      "docs",
      "BASE-07: из README доступны путь ставки, full, проверка отказа и измерения",
    ),
    architecture(
      "docs-evidence",
      "BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста",
    ),
    architecture(
      "docs-evidence",
      "BASE-07: события обычного и race-прогона Go различают pass, skip и fail",
    ),
    architecture(
      "evidence",
      "BASE-07: малый профиль, ошибка после отметки и изменение go.sum не проходят как полный прогон",
    ),
  ],
  [
    "BASE-08",
    "scripts/load.mjs",
    "verifyBaseline",
    architecture(
      "platform",
      "BASE-08: версия, профиль и обязательные команды проверяются до старта стенда",
    ),
    ["scripts/load.mjs", "verifyBaseline", "pnpm test:load"],
    ["tests/demo/demo-proof.cjs", "main", "pnpm demo:proof"],
    golden,
    race("wallets"),
    finance,
    ["scripts/restore.mjs", "verifyRestore", "pnpm test:smoke"],
  ],
  [
    "EV-01",
    `${backend}/platform/src/messaging/integration-log.ts`,
    "appendIntegration",
    rollback,
    integration("events/recipients", "recipients"),
  ],
  [
    "EV-02",
    `${backend}/auction/src/infrastructure/events/integration.mapper.ts`,
    "appendTransition",
    golden,
    integration("failures/publisher-crash", "outage"),
  ],
  [
    "EV-03",
    `${backend}/platform/src/messaging/kafka/relay.ts`,
    "KafkaRelay.flush",
    ["tests/integration/events/events.test.cjs", "brokerOutage", "pnpm test:events"],
  ],
  [
    "EV-04",
    `${backend}/platform/src/messaging/kafka/relay.ts`,
    "KafkaRelay.confirm",
    ["tests/integration/events/events.test.cjs", "ackCrash", "pnpm test:events"],
  ],
  [
    "EV-05",
    `${backend}/platform/src/messaging/kafka/relay.ts`,
    "KafkaRelay.claim",
    ["tests/integration/events/events.test.cjs", "ordering", "pnpm test:events"],
  ],
  [
    "EV-06",
    `${backend}/platform/src/messaging/kafka/quarantine.ts`,
    "redrive",
    ["tests/integration/events/recovery.cjs", "quarantine", "pnpm test:events"],
  ],
  [
    "EV-07",
    "apps/analytics/internal/contracts/event.go",
    "Decode",
    [
      "tests/contracts/events/events.test.mjs",
      "EV-07: канонические суммы, версии, закрытый документ и совместимый читатель",
      "pnpm events:check",
    ],
    ...["contracts", "race"].map((suite) => [
      "apps/analytics/internal/contracts/compatibility_test.go",
      "TestCompatibility",
      `pnpm test:go:${suite}`,
      "tradeflow.local/analytics/internal/contracts",
    ]),
  ],
  [
    "EV-08",
    `${backend}/platform/src/messaging/archive/export.ts`,
    "exportArchive",
    ["tests/integration/events/archive.test.cjs", "upgrade", "pnpm test:events"],
  ],
  [
    "EV-09",
    `${backend}/platform/src/messaging/kafka/positions.ts`,
    "validateVector",
    ["tests/integration/events/recovery.cjs", "lostRange", "pnpm test:events"],
  ],
  [
    "NT-01",
    "apps/notifications-delivery/src/infrastructure/pg-inbox.ts",
    "PgInbox.record",
    notification("crash"),
    notification("recover"),
    integration("events/recipients", "recipients"),
  ],
  [
    "NT-02",
    "apps/notifications-delivery/src/application/dispatch-signal.ts",
    "dispatchSignal",
    notification("recover"),
  ],
  [
    "NT-03",
    `${backend}/notifications/src/infrastructure/pg-inbox.ts`,
    "notifyParticipants",
    notification("rollback"),
    integration("identity/access", "checkAccess"),
  ],
  [
    "AN-01",
    "apps/analytics/internal/clickhouse/reader.go",
    "Reader.Summary",
    ["tests/integration/analytics/analytics.test.cjs", "golden", "pnpm test:analytics"],
  ],
  [
    "AN-02",
    "apps/analytics/internal/kafka/consumer.go",
    "Consumer.process",
    ["tests/integration/analytics/analytics.test.cjs", "restart", "pnpm test:analytics"],
    ["tests/integration/analytics/analytics.test.cjs", "incident", "pnpm test:analytics"],
    [
      "apps/analytics/internal/ingestion/checkpoint_test.go",
      "TestPrefix",
      "pnpm test:go:race",
      "tradeflow.local/analytics/internal/ingestion",
    ],
  ],
  [
    "AN-03",
    "apps/analytics/migrations/0002_canonical_views.sql",
    "line:CREATE VIEW IF NOT EXISTS deal_groups AS",
    ["tests/integration/analytics/analytics.test.cjs", "conflicts", "pnpm test:analytics"],
    ["tests/integration/analytics/http.test.cjs", "integrity", "pnpm test:analytics"],
    [
      "apps/analytics/internal/recovery/client_test.go",
      "TestReportMeasurementScope",
      "pnpm test:go:race",
      "tradeflow.local/analytics/internal/recovery",
    ],
  ],
  [
    "AN-04",
    "apps/analytics/migrations/0002_canonical_views.sql",
    "line:CREATE VIEW IF NOT EXISTS latest_lot_groups AS",
    ["tests/integration/analytics/analytics.test.cjs", "reorder", "pnpm test:analytics"],
    ["tests/integration/analytics/http.test.cjs", "integrity", "pnpm test:analytics"],
  ],
  [
    "AN-05",
    "apps/api/src/http/analytics/analytics.controller.ts",
    "AnalyticsController.checked",
    ["tests/integration/analytics/http.test.cjs", "reports", "pnpm test:analytics"],
    ["tests/integration/analytics/http.test.cjs", "revoke", "pnpm test:analytics"],
    ["tests/integration/analytics/http.test.cjs", "outage", "pnpm test:analytics"],
    [
      "apps/analytics/internal/httpapi/auth_test.go",
      "TestContext",
      "pnpm test:go:race",
      "tradeflow.local/analytics/internal/httpapi",
    ],
  ],
  [
    "AN-06",
    `${backend}/platform/src/messaging/archive/analytics.ts`,
    "verifyAnalytics",
    ["tests/integration/analytics/recovery.test.cjs", "recover", "pnpm test:analytics"],
    ["tests/integration/analytics/recovery.test.cjs", "dimensions", "pnpm test:analytics"],
    ["tests/integration/analytics/recovery.test.cjs", "bidirectional", "pnpm test:analytics"],
    ["tests/integration/analytics/recovery.test.cjs", "closingAtBoundary", "pnpm test:analytics"],
    ["tests/integration/analytics/recovery.test.cjs", "liveAnalytics", "pnpm test:analytics"],
    ["tests/support/replacement.cjs", "replacement", "pnpm test:analytics"],
    architecture("platform", "AN-06: повтор замены после обрыва перезапуска читателя"),
  ],
  [
    "AN-07",
    `${web}/views/company-analytics/ui/company-analytics-view.tsx`,
    "CompanyAnalyticsView",
    ["tests/e2e/analytics.mjs", "browser", "pnpm test:analytics"],
  ],
  [
    "AN-08",
    "apps/analytics/internal/clickhouse/charts.go",
    "Reader.Activity",
    ["tests/integration/analytics/http.test.cjs", "partial", "pnpm test:analytics"],
    ["tests/integration/analytics/http.test.cjs", "activity", "pnpm test:analytics"],
    ["tests/integration/analytics/http.test.cjs", "outage", "pnpm test:analytics"],
  ],
  [
    "SE-01",
    "apps/search/src/domain/normalize-model.ts",
    "analyzeCodes",
    ["tests/integration/search/search.test.cjs", "shadow", "pnpm test:search"],
    ["tests/e2e/search.mjs", "catalogBrowser", "pnpm test:search"],
  ],
  [
    "SE-02",
    "apps/search/src/infrastructure/opensearch/query-builder.ts",
    "queryBody",
    ["tests/integration/search/search.test.cjs", "shadow", "pnpm test:search"],
  ],
  [
    "SE-03",
    "apps/search/src/application/index-documents.ts",
    "documentOf",
    ["tests/integration/search/search.test.cjs", "replay", "pnpm test:search"],
  ],
  [
    "SE-04",
    "apps/search/src/infrastructure/opensearch/bulk-writer.ts",
    "BulkWriter.write",
    ["tests/integration/search/search.test.cjs", "shadow", "pnpm test:search"],
    [
      "apps/search/test/search.test.cjs",
      "SE-04: после частичного отказа повторяется только 429, неожиданный размер ответа останавливает пакет",
      "pnpm test:search",
    ],
  ],
  [
    "SE-05",
    "apps/api/src/http/search/catalog-engine.ts",
    "CatalogEngine.list",
    ["tests/e2e/search.mjs", "catalogBrowser", "pnpm test:search"],
    ["tests/integration/search/search.test.cjs", "replay", "pnpm test:search"],
    ["tests/support/opensearch.cjs", "privateConfig", "pnpm test:search"],
    architecture(
      "platform",
      "SE-05: OpenSearch отклоняет доступный группе ключ узла и символьную ссылку",
    ),
    architecture("platform", "SE-05: Compose передаёт клиентам поиска только сертификат CA"),
  ],
  [
    "SE-06",
    "apps/api/src/http/search/catalog-engine.ts",
    "CatalogEngine.indexed",
    ["tests/integration/search/pages.test.cjs", "pages", "pnpm test:search"],
    ["tests/integration/search/pages.test.cjs", "snapshotBudget", "pnpm test:search"],
    unit(
      "marketplace-session",
      "SE-06: фокус и восстановление сети обновляют одну страницу без нового PIT",
    ),
    unit(
      "marketplace-session",
      "SE-06: 32 каталога обновляют видимые карточки без новых PIT и смены курсора",
    ),
    ["tests/e2e/search.mjs", "emptyNavigation", "pnpm test:search"],
    ["tests/e2e/search.mjs", "continuationBrowser", "pnpm test:search"],
  ],
  [
    "SE-07",
    "apps/api/src/http/search/catalog-engine.ts",
    "CatalogEngine.list",
    ["tests/integration/search/pages.test.cjs", "outage", "pnpm test:search"],
  ],
  [
    "SE-08",
    "libs/backend/platform/src/messaging/archive/search.ts",
    "verifySearch",
    ["tests/integration/search/pages.test.cjs", "generations", "pnpm test:search"],
    ["tests/integration/search/pages.test.cjs", "recoverSwitch", "pnpm test:search"],
    ["tests/integration/search/pages.test.cjs", "liveSwitch", "pnpm test:search"],
    ["tests/integration/search/pages.test.cjs", "lostSwitchRange", "pnpm test:search"],
    ["tests/integration/search/pages.test.cjs", "replaceDamaged", "pnpm test:search"],
    architecture(
      "platform",
      "SE-08: отзыв намерения требует своего UUID и доказанного отсутствия эффекта",
    ),
  ],
  [
    "SE-09",
    "apps/search/src/infrastructure/opensearch/query-builder.ts",
    "queryBody",
    ["tests/integration/search/evaluate.test.cjs", "evaluate", "pnpm search:evaluate"],
  ],
  [
    "KUBE-01",
    "deploy/scripts/render.mjs",
    "render",
    ["deploy/charts/tradeflow/tests/charts.test.mjs", "renderProfiles", "pnpm k8s:check"],
  ],
  [
    "KUBE-02",
    "deploy/scripts/release.mjs",
    "up",
    ["deploy/tests/core.mjs", "coldStart", "pnpm k8s:test:core"],
  ],
  [
    "KUBE-03",
    "deploy/charts/tradeflow/templates/workloads/applications.yaml",
    'line:{{- $_ := set $env "API_BASE_URL" $v.apiOrigin }}',
    ["deploy/tests/edge.mjs", "originCheck", "pnpm k8s:test:core"],
    ["deploy/tests/edge.mjs", "edgeRound", "pnpm k8s:test:core"],
    ["deploy/tests/upgrade.mjs", "webUpgrade", "pnpm k8s:test:core"],
    ["tests/e2e/previous-build.mjs", "composeAssets", "pnpm test:e2e"],
  ],
  [
    "KUBE-04",
    "deploy/charts/tradeflow/templates/workloads/applications.yaml",
    "line:rollingUpdate: {maxUnavailable: 0, maxSurge: 1}",
    ["deploy/tests/rolling.mjs", "rolling", "pnpm k8s:test:core"],
    ["deploy/tests/discrepancy.mjs", "discrepancy", "pnpm k8s:test:core"],
  ],
  [
    "KUBE-05",
    "deploy/charts/tradeflow/templates/scaling/autoscale.yaml",
    "line:kind: HorizontalPodAutoscaler",
    ["deploy/tests/scale.mjs", "scale", "pnpm k8s:test:core"],
    ["deploy/tests/network.mjs", "independentSeries", "pnpm k8s:test:core"],
  ],
  [
    "KUBE-06",
    "deploy/charts/tradeflow/templates/policies/network.yaml",
    "line:metadata: {name: deny-all}",
    ["deploy/tests/network.mjs", "network", "pnpm k8s:test:core"],
    ["deploy/tests/network.mjs", "telemetry", "pnpm k8s:test:core"],
  ],
  [
    "KUBE-07",
    "deploy/scripts/backup.mjs",
    "restore",
    ["deploy/tests/resume.mjs", "resumeWithData", "pnpm k8s:test:core"],
  ],
  [
    "KUBE-08",
    "deploy/charts/tradeflow/templates/jobs/schema.yaml",
    "line:helm.sh/hook: pre-install,pre-upgrade",
    ["deploy/tests/upgrade.mjs", "upgrade", "pnpm k8s:test:core"],
    ["deploy/tests/upgrade.mjs", "pendingUpgrade", "pnpm k8s:test:core"],
  ],
  [
    "KUBE-09",
    "deploy/scripts/gitops.mjs",
    "sync",
    ["deploy/tests/gitops.mjs", "gitopsRound", "pnpm k8s:test:gitops"],
    ["deploy/tests/gitops.mjs", "resumeOperation", "pnpm k8s:test:gitops"],
    ["deploy/tests/gitops.mjs", "failedRelease", "pnpm k8s:test:gitops"],
  ],
  [
    "KUBE-10",
    "deploy/scripts/projections.mjs",
    "verifyProjection",
    ["deploy/tests/profiles.mjs", "profileRounds", "pnpm k8s:test:profiles"],
    ["deploy/tests/projection-rollback.mjs", "projectionRollback", "pnpm k8s:test:profiles"],
  ],
  [
    "KUBE-11",
    "deploy/scripts/headlamp.mjs",
    "operatorAccess",
    ["deploy/tests/headlamp.test.mjs", "operatorPolicy", "pnpm k8s:check"],
    ["deploy/tests/headlamp.mjs", "headlampSession", "pnpm k8s:test:headlamp"],
  ],
];

// Номера ревью не входят в реестр приёмки и не дают статуса продуктовым ID.
export const regressions = [
  [
    "F2",
    `${details}/refresh-scheduler.ts`,
    "createRefreshScheduler",
    unit("refresh-scheduler", "F2: 600 событий за 18 секунд, сверка не вытеснена потоком"),
    unit("refresh-scheduler", "LIVE-02: пропущенный сигнал, потеря сокета и возврат из offline"),
    browser,
  ],
  [
    "F3",
    `${web}/shared/lib/command-intent.ts`,
    "commandIntent",
    unit("command-intent", "F3: причина и версия фиксируются до окончательного ответа"),
    ["tests/e2e/seller-intent.mjs", "verifySellerIntent", "pnpm test:e2e"],
  ],
  [
    "F5",
    `${web}/features/edit-auction/model/build-draft-patch.ts`,
    "buildDraftPatch",
    unit("draft-patch", "F5: очистка полей отправляет null только для изменённых значений"),
    integration("auctions/draft-patch", "checkDraftPatch"),
    ["tests/e2e/draft-patch.mjs", "verifyDraftPatch", "pnpm test:e2e"],
  ],
  [
    "F6",
    `${web}/views/auction-details/server.ts`,
    "loadAuction",
    ["tests/e2e/dev-ssr.mjs", "verifyDevSsr", "pnpm test:dev"],
    ["tests/e2e/organization-context.mjs", "verifyOrganizationContext", "pnpm test:e2e"],
    ["tests/e2e/organization-context.mjs", "verifyOrganizationOnboarding", "pnpm test:e2e"],
  ],
];
