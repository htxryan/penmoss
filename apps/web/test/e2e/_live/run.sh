#!/bin/bash
# Builds the web app for production, serves it, and runs the scripts named in LIVE_RUN.
set -u
export LIVE_RUN LIVE_OUT="${LIVE_OUT:-$PWD/live-out}" LIVE_PORT_WEB="${LIVE_PORT_WEB:-5988}"
export LIVE_URL=http://localhost:$LIVE_PORT_WEB
mkdir -p "$LIVE_OUT"
cd apps/web || exit 1
[ -n "${LIVE_BUILT:-}" ] || pnpm exec vite build --outDir dist/live --emptyOutDir --logLevel warn
pnpm exec vite preview --outDir dist/live --port "$LIVE_PORT_WEB" --strictPort > "$LIVE_OUT/preview.log" 2>&1 &
V=$!
trap 'kill $V' EXIT
for _ in $(seq 1 60); do curl -sf "$LIVE_URL/" > /dev/null && break; sleep 1; done
pnpm exec playwright test -c test/e2e/_live.config.ts 2>&1 | tee "$LIVE_OUT/log.txt"
