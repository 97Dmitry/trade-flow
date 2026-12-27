# language=Dockerfile
# TradeFlow Web — multi-stage build with Next.js standalone output
# Stage 1: deps — install all dependencies
FROM node:26-alpine AS deps
WORKDIR /app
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
    npm install -g pnpm@12.31.0 && \
    pnpm --filter trade-flow --filter @tradeflow/web... --filter @tradeflow/contracts install --frozen-lockfile

# Stage 2: builder — Next.js production build (standalone)
FROM deps AS builder
ENV NEXT_TELEMETRY_DISABLED=1
COPY apps/web apps/web
COPY libs/contracts libs/contracts
COPY nx.json tsconfig.base.json tsconfig.server.json ./
ARG WEB_BUILD=local
ENV NEXT_PUBLIC_WEB_BUILD=$WEB_BUILD
RUN NX_DAEMON=false NX_NO_CLOUD=true pnpm exec nx run-many -t build -p web

# Stage 3: run — standalone output only, no build tools
FROM node:26-alpine AS run
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=builder /app/apps/web/.next/standalone /app
COPY --from=builder /app/apps/web/.next/static /app/apps/web/.next/static
COPY infra/web-assets.mjs infra/web-server.mjs /app/
RUN mkdir /assets && chown node:node /assets
ENV PORT=3000
EXPOSE 3000 3002
USER node
CMD ["node", "/app/apps/web/server.js"]
