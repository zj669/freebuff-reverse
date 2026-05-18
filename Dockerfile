# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim AS web-build

WORKDIR /src/webui
COPY webui/package*.json ./
RUN npm ci

COPY webui/ ./
RUN mkdir -p ../web && npm run build

FROM golang:1.24.1-bookworm AS go-build

ARG TARGETOS=linux
ARG TARGETARCH=amd64

WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download

COPY . .
COPY --from=web-build /src/web/index.html ./web/index.html
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w" -o /out/freebuff-reverse ./cmd/gateway

FROM alpine:3.22 AS runtime

ARG APP_UID=1000
ARG APP_GID=1000

ENV LISTEN_ADDR=:30080 \
    DB_PATH=/data/freebuff-reverse.db \
    TZ=Asia/Shanghai

RUN set -eux \
    && addgroup -g "$APP_GID" -S app \
    && adduser -u "$APP_UID" -S -D -G app -h /home/app -s /sbin/nologin app \
    && mkdir -p /app /data \
    && apk add --no-cache ca-certificates su-exec tzdata \
    && chown -R app:app /app /data /home/app

COPY --from=go-build --chown=app:app /out/freebuff-reverse /app/freebuff-reverse
COPY --chown=app:app docker-entrypoint.sh /app/docker-entrypoint.sh

RUN chmod 0755 /app/freebuff-reverse /app/docker-entrypoint.sh

WORKDIR /app
EXPOSE 30080

ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["/app/freebuff-reverse"]
