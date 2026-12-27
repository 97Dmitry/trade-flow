FROM node:26-alpine AS builder
WORKDIR /app
RUN npm install -g pnpm@12.31.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/notifications-delivery/package.json apps/notifications-delivery/
COPY apps/search/package.json apps/search/
COPY apps/cli/package.json apps/cli/
COPY apps/web/package.json apps/web/
COPY libs/contracts/package.json libs/contracts/
COPY libs/backend/auction/package.json libs/backend/auction/
COPY libs/backend/audit/package.json libs/backend/audit/
COPY libs/backend/identity/package.json libs/backend/identity/
COPY libs/backend/ledger/package.json libs/backend/ledger/
COPY libs/backend/notifications/package.json libs/backend/notifications/
COPY libs/backend/organization/package.json libs/backend/organization/
COPY libs/backend/platform/package.json libs/backend/platform/
COPY libs/backend/reporting/package.json libs/backend/reporting/
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter '!@tradeflow/web' install --frozen-lockfile
COPY nx.json tsconfig.base.json tsconfig.server.json ./
COPY apps/api apps/api
COPY apps/worker apps/worker
COPY apps/notifications-delivery apps/notifications-delivery
COPY apps/search apps/search
COPY apps/cli apps/cli
COPY libs/backend libs/backend
COPY libs/contracts libs/contracts
RUN NX_DAEMON=false NX_NO_CLOUD=true pnpm exec nx run-many -t build -p api worker cli notifications-delivery search

# В локальных зависимостях оставляем только собранный пакет и его манифест.
RUN for pkg in apps/api apps/worker apps/notifications-delivery apps/search apps/cli libs/backend/* libs/contracts; do \
      find "$pkg" -mindepth 1 -maxdepth 1 ! -name index ! -name dist ! -name package.json ! -name node_modules -exec rm -rf {} +; \
    done
FROM builder AS tools
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter @tradeflow/cli --prod deploy --legacy /prod/cli

FROM builder AS service
# Удаляем точки входа CLI до того, как pnpm скопирует пакеты в образы сервисов.
COPY infra/service-packages.mjs ./
RUN node service-packages.mjs
FROM service AS search-build
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter @tradeflow/search --prod deploy --legacy /prod/search
FROM search-build AS search-service
RUN rm -rf /prod/search/index /prod/search/dist/cli.* \
    /prod/search/dist/infrastructure/opensearch/cli.* \
    /prod/search/dist/infrastructure/opensearch/aliases.* \
    /prod/search/dist/infrastructure/opensearch/reconcile.*
FROM search-service AS search-reader-build
RUN rm -rf /prod/search/dist/indexer.* \
    /prod/search/dist/infrastructure/opensearch/writer.* \
    /prod/search/dist/infrastructure/opensearch/bulk-writer.*
FROM search-service AS search-writer-build
RUN rm -rf /prod/search/dist/main.* /prod/search/dist/api
FROM service AS deployed
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter @tradeflow/api --prod deploy --legacy /prod/api && \
    pnpm --filter @tradeflow/worker --prod deploy --legacy /prod/worker && \
    pnpm --filter @tradeflow/notifications-delivery --prod deploy --legacy /prod/notifications-delivery

FROM node:26-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
USER node

FROM runtime AS worker
COPY --from=deployed /prod/worker apps/worker
CMD ["node", "apps/worker/dist/main.js"]

FROM runtime AS notifications-delivery
COPY --from=deployed /prod/notifications-delivery apps/notifications-delivery
CMD ["node", "apps/notifications-delivery/dist/main.js"]

FROM runtime AS cli
USER root
RUN mkdir -p /archives /outgoing/analytics /outgoing/search && chown -R node:node /archives /outgoing
USER node
COPY --from=tools /prod/cli apps/cli
COPY db/migrations db/migrations
COPY db/bootstrap db/bootstrap
COPY apps/notifications-delivery/migrations apps/notifications-delivery/migrations
ENTRYPOINT ["node", "apps/cli/dist/main.js"]

FROM cli AS search-verify
COPY --from=search-build /prod/search apps/search

FROM runtime AS search-tools
COPY --from=search-build /prod/search apps/search
ENTRYPOINT ["node","apps/search/dist/cli.js"]

FROM runtime AS search-reader
COPY --from=search-reader-build /prod/search apps/search
CMD ["node","apps/search/dist/main.js"]

FROM runtime AS search-indexer
COPY --from=search-writer-build /prod/search apps/search
CMD ["node","apps/search/dist/indexer.js"]

FROM runtime AS api
COPY --from=deployed /prod/api apps/api
EXPOSE 3001
CMD ["node", "apps/api/dist/main.js"]
