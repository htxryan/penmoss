#!/bin/zsh
# regen.sh: regenerate generated files in the plugin-platform worktree; prints changed files
cd /Users/redhale/src/penmoss/.claude/worktrees/plugin-platform
export PATH=/Users/redhale/.nvm/versions/node/v24.14.0/bin:$PATH
pnpm install --fix-lockfile >/dev/null 2>&1
pnpm install --frozen-lockfile >/dev/null 2>&1 || echo "INSTALL FAILED"
node packages/plugin-runner/scripts/build-runner.mjs >/dev/null && node apps/relay/scripts/app-css.mjs >/dev/null && node apps/relay/scripts/add-flow.mjs >/dev/null
pnpm exec prettier --write --log-level warn apps/relay/src/*.gen.ts packages/plugin-runner/src/runner.gen.ts docs/decisions.md
git status --short | grep -v '^??' || true
