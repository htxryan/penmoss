#!/bin/zsh
# casc.sh <lower-local> <branch> : local s-<short> = origin/<branch> + merge <lower-local>; regen add-flow on conflict
set -e
cd /Users/redhale/src/penmoss/.claude/worktrees/plugin-platform
export PATH=/Users/redhale/.nvm/versions/node/v24.14.0/bin:$PATH
lower=$1; br=$2; loc=s-${br##*/}
git checkout -q -B $loc origin/$br
if git merge --no-edit $lower >/dev/null 2>&1; then echo "CLEAN $loc"; exit 0; fi
for f in apps/relay/src/add-flow.gen.ts apps/relay/src/app-css.gen.ts packages/plugin-runner/src/runner.gen.ts pnpm-lock.yaml; do
  if git ls-files -u $f | grep -q .; then if [ $f = pnpm-lock.yaml ]; then git checkout -q --ours $f; else git checkout -q --theirs $f; fi; fi
done
if git ls-files -u docs/decisions.md | grep -q .; then python3 /private/tmp/claude-501/-Users-redhale-src-penmoss/0819e6c6-5a64-5c99-b660-d3d7ada2eba7/scratchpad/dec.py; fi
git add apps/relay/src/*.gen.ts packages/plugin-runner/src/runner.gen.ts pnpm-lock.yaml docs/decisions.md 2>/dev/null || true
echo "CONFLICTS $loc:"; git diff --name-only --diff-filter=U
