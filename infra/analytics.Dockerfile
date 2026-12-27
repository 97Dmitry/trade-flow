FROM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
ENV CGO_ENABLED=0 GOTOOLCHAIN=local GOTELEMETRY=off GOPRIVATE=tradeflow.local/*
WORKDIR /src
# Модули остаются в слое сборки: BuildKit может очистить cache mount
# независимо от сохранённого результата go mod download.
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN --network=none --mount=type=cache,target=/root/.cache/go-build \
    GOPROXY=off go build -mod=readonly -trimpath -o /out/ ./cmd/...

FROM alpine:3.23@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2
COPY --from=build /out/ /usr/local/bin/
USER 1000:1000
CMD ["api"]
