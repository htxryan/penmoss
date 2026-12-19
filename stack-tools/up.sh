#!/bin/sh
# up.sh <target-branch> <source-ref>: merge source into origin/target on a detached HEAD; regen add-flow; report conflicts.
set -e
cd /Users/redhale/src/penmoss/.claude/worktrees/plugin-platform
export PATH=/Users/redhale/.nvm/versions/node/v24.14.0/bin:$PATH
git fetch -q origin "$1"
git checkout -q --detach "origin/$1"
if git merge --no-edit "$2" >/dev/null 2>&1; then echo "CLEAN"; else
  if git status --short | grep -q "^UU apps/relay/src/add-flow.gen.ts"; then git checkout --theirs apps/relay/src/add-flow.gen.ts; fi
  git status --short | grep -E "^(UU|AA|DU|UD)" || true
fi
node apps/relay/scripts/add-flow.mjs >/dev/null && pnpm exec prettier --write --log-level warn apps/relay/src/add-flow.gen.ts
git status --short apps/relay/src/add-flow.gen.ts
