# language=Dockerfile
# TradeFlow API — multi-stage build
FROM node:26-alpine AS base
WORKDIR /app
RUN npm install -g pnpm@12.30.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY libs/contracts/package.json libs/contracts/

FROM base AS runtime-deps
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter @tradeflow/api install --prod --frozen-lockfile

FROM base AS builder
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter @tradeflow/api install --frozen-lockfile
COPY apps/api/src apps/api/src
COPY apps/api/tsconfig.json apps/api/
COPY libs/contracts libs/contracts
COPY tsconfig.base.json ./
RUN pnpm --dir apps/api build

FROM node:26-alpine AS run
WORKDIR /app
ENV NODE_ENV=production
COPY --from=runtime-deps /app/node_modules /app/node_modules
COPY --from=runtime-deps /app/apps/api/node_modules /app/apps/api/node_modules
COPY --from=builder /app/apps/api/dist /app/apps/api/dist
COPY db/migrations db/migrations
COPY db/bootstrap db/bootstrap
EXPOSE 3001
USER node
CMD ["node", "/app/apps/api/dist/src/main.js"]
