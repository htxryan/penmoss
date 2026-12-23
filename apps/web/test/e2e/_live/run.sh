#!/bin/bash
# Builds the web app for production, serves it, and runs the scripts named in run.txt.
set -u
LIVE_RUN="$(tr '\n' ' ' < apps/web/test/e2e/_live/run.txt | sed 's/ *$//')"
export LIVE_SEED=
export LIVE_RUN LIVE_OUT="$PWD/live-out" LIVE_URL=http://localhost:5988
mkdir -p "$LIVE_OUT"
cd apps/web || exit 1
pnpm exec vite build --outDir dist/live --emptyOutDir --logLevel warn
pnpm exec vite preview --outDir dist/live --port 5988 --strictPort > "$LIVE_OUT/preview.log" 2>&1 &
for _ in $(seq 1 60); do curl -sf http://localhost:5988/ > /dev/null && break; sleep 1; done
pnpm exec playwright test -c test/e2e/_live.config.ts 2>&1 | tee "$LIVE_OUT/log.txt"
