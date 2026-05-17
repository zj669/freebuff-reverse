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

FROM python:3.12-slim-bookworm AS runtime

ARG DEBIAN_FRONTEND=noninteractive

ENV LISTEN_ADDR=:30080 \
    DB_PATH=/data/freebuff-reverse.db \
    FREEBUFF_AUTO_LOGIN_PYTHON=python \
    FREEBUFF_AUTO_LOGIN_SCRIPT=/app/scripts/freebuff_auto_login.py \
    FREEBUFF_AUTO_LOGIN_PROFILE_ROOT=/data/freebuff-login-profiles \
    PLAYWRIGHT_BROWSERS_PATH=/opt/playwright-browsers \
    XDG_CACHE_HOME=/opt/browser-cache \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    TZ=Asia/Shanghai

COPY scripts/freebuff_auto_login_requirements.txt /tmp/freebuff_auto_login_requirements.txt

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl libgtk-3-0 tini tzdata \
    && python -m pip install --upgrade pip \
    && python -m pip install -r /tmp/freebuff_auto_login_requirements.txt \
    && python -m playwright install --with-deps chromium \
    && python -m camoufox fetch \
    && rm -rf /var/lib/apt/lists/* /tmp/freebuff_auto_login_requirements.txt

RUN apt-get update \
    && apt-get install -y --no-install-recommends gosu \
    && rm -rf /var/lib/apt/lists/*

ARG APP_UID=1000
ARG APP_GID=1000

RUN set -eux \
    && groupadd --gid "$APP_GID" app \
    && useradd --uid "$APP_UID" --gid app --home-dir /home/app --create-home --shell /usr/sbin/nologin app \
    && mkdir -p /app/scripts /data/freebuff-login-profiles "$PLAYWRIGHT_BROWSERS_PATH" "$XDG_CACHE_HOME" \
    && chown -R app:app /app /data "$PLAYWRIGHT_BROWSERS_PATH" "$XDG_CACHE_HOME" /home/app

COPY --from=go-build /out/freebuff-reverse /app/freebuff-reverse
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
COPY scripts/freebuff_auto_login.py /app/scripts/freebuff_auto_login.py

RUN chmod 0755 /app/freebuff-reverse /app/docker-entrypoint.sh /app/scripts/freebuff_auto_login.py \
    && chown -R app:app /app

WORKDIR /app
EXPOSE 30080

ENTRYPOINT ["/usr/bin/tini", "--", "/app/docker-entrypoint.sh"]
CMD ["/app/freebuff-reverse"]
