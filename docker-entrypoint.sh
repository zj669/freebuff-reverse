#!/bin/sh
set -eu

if [ "$(id -u)" = "0" ]; then
  mkdir -p \
    /data/freebuff-login-profiles \
    "${PLAYWRIGHT_BROWSERS_PATH:-/opt/playwright-browsers}" \
    "${XDG_CACHE_HOME:-/opt/browser-cache}"
  chown -R app:app \
    /data \
    "${PLAYWRIGHT_BROWSERS_PATH:-/opt/playwright-browsers}" \
    "${XDG_CACHE_HOME:-/opt/browser-cache}"
  exec gosu app "$@"
fi

exec "$@"
