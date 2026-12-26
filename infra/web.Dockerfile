# language=Dockerfile
# TradeFlow Web — multi-stage build with Next.js standalone output
# Stage 1: deps — install all dependencies
FROM node:26-alpine AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY libs/contracts/package.json libs/contracts/
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    npm install -g pnpm@12.30.1 && \
    pnpm --filter @tradeflow/web install --frozen-lockfile

# Stage 2: builder — Next.js production build (standalone)
FROM deps AS builder
ENV NEXT_TELEMETRY_DISABLED=1
COPY apps/web apps/web
COPY libs/contracts libs/contracts
COPY tsconfig.base.json ./
RUN pnpm --dir apps/web build

# Stage 3: run — standalone output only, no build tools
FROM node:26-alpine AS run
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=builder /app/apps/web/.next/standalone /app
COPY --from=builder /app/apps/web/.next/static /app/apps/web/.next/static
ENV PORT=3000
EXPOSE 3000
USER node
CMD ["node", "/app/apps/web/server.js"]
