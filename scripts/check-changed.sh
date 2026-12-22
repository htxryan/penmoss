#!/bin/sh
# `task check:changed` (A1176, A1224): the parts of `task check` that the change you are about to
# commit can affect, for running before each commit. `task check` (and CI's Check job) still run
# everything before a push, so nothing is checked less; it is checked less often while a branch is
# being built.
#
#   sh scripts/check-changed.sh            # what you are about to commit; the last commit if clean
#   sh scripts/check-changed.sh main       # everything since the merge base with another ref
#
# Changed means staged, unstaged or untracked against HEAD; with nothing uncommitted, the files of
# HEAD's own commit. What runs:
#   - ESLint, stylelint and Prettier on the changed files only; knip's unused exports (the whole
#     repo, a few seconds) when a script changed, and detekt's dead-code rules
#     (`task lint:kotlin`) when a Kotlin file changed;
#   - typecheck and unit tests of every package with a changed file, and of every package that
#     depends on one (pnpm's `...[<ref>]` filter);
#   - CI's script and workflow checks (`task releases:test`, `task workflows:test`, `task ci:lint`)
#     when anything under .github changed, the Play upload script tests when apps/android/play
#     changed, and a changed scripts/<name>.mjs's own scripts/<name>.test.mjs.
# A change to shared config (lockfile, root package.json, tsconfig.base.json, the lint and format
# configs, the Taskfile, the vitest config every package starts from, the Workers' shared runtime
# types) can affect any package, so it runs the whole `task check` instead.
#
# Only heavy work waits for one of the Mac's heavy-job slots (scripts/heavy.sh, W12): that whole
# `task check`, and unit tests that select more than PENMOSS_CHECK_LIGHT_PACKAGES packages
# (default 2). Lint, format and typecheck never wait. PENMOSS_CHECK_CHANGED_PLAN=1 prints what
# would run and stops.
set -eu

cd "$(dirname "$0")/.."
if [ -n "${1:-}" ]; then
  base="$(git merge-base HEAD "$1")"
  against="$1"
elif [ -n "$(git status --porcelain)" ]; then
  base="$(git rev-parse HEAD)"
  against='HEAD'
else
  base="$(git rev-parse HEAD~1)"
  against='the last commit'
fi

changed="$(
  {
    git diff --name-only --diff-filter=ACMR "$base"
    git ls-files --others --exclude-standard
  } | sort -u
)"

plan() {
  if [ -n "${PENMOSS_CHECK_CHANGED_PLAN:-}" ]; then
    echo "[check:changed] plan: $1"
    exit 0
  fi
}

if [ -z "$changed" ]; then
  echo "[check:changed] nothing changed against $against"
  exit 0
fi

if echo "$changed" | grep -qE '^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig\.base\.json|eslint\.config\.js|stylelint\.config\.js|\.prettierrc[^/]*|\.prettierignore|Taskfile\.yml|scripts/vitest-shared\.mjs|types/workers-runtime\.d\.ts)$|^packages/lint/'; then
  plan 'full'
  echo '[check:changed] shared config changed: running the whole `task check`'
  exec task check
fi

# The package each changed file sits in: the nearest package.json above it, wherever it is
# (apps/*, packages/*, plugins/*, site, apps/android/editor). pnpm's `...[<ref>]` filter below
# finds tracked changes by itself; untracked files count only through this list.
packages="$(echo "$changed" | while IFS= read -r f; do
  d="$(dirname "$f")"
  found=''
  while [ "$d" != '.' ] && [ "$d" != '/' ]; do
    if [ -f "$d/package.json" ]; then
      echo "$d"
      found=1
      break
    fi
    d="$(dirname "$d")"
  done
  if [ -z "$found" ] && echo "$f" | grep -qE '^plugins/[^/]+/penmoss-plugin\.json$'; then
    echo 'packages/plugins'
  fi
done | sort -u)"

count="$(echo "$changed" | wc -l | tr -d ' ')"
plan "files $count${packages:+ in $(echo "$packages" | tr '\n' ' ' | sed 's/ $//')}"
echo "[check:changed] $count changed files against $against ($(git rev-parse --short "$base"))"

sh scripts/no-plan-files.sh

# Lint and format: only the changed files that still exist.
existing="$(echo "$changed" | while IFS= read -r f; do [ -f "$f" ] && echo "$f"; done)"
scripts="$(echo "$existing" | grep -E '\.(ts|tsx|js|mjs|cjs|jsx)$' || true)"
styles="$(echo "$existing" | grep -E '\.css$' || true)"
docs="$(echo "$existing" | grep -E '^site/src/content/docs/docs/.*\.mdx?$' || true)"

# The user docs' style (docs/user-docs.md, A1725).
if [ -n "$docs" ]; then
  echo "$docs" | tr '\n' '\0' | xargs -0 node scripts/docs-style.mjs
fi
if echo "$changed" | grep -q '^scripts/docs-style'; then
  node --test scripts/docs-style.test.mjs
fi

if [ -n "$scripts" ]; then
  # astro:content's types for the site's content config (see Taskfile.yml's lint).
  if echo "$scripts" | grep -q '^site/'; then pnpm --filter @penmoss/site exec astro sync > /dev/null; fi
  echo "[check:changed] eslint: $(echo "$scripts" | wc -l | tr -d ' ') files"
  echo "$scripts" | tr '\n' '\0' |
    NODE_OPTIONS="${NODE_OPTIONS:-} --max-old-space-size=4096" xargs -0 pnpm exec eslint --no-warn-ignored
fi
if [ -n "$scripts" ]; then
  pnpm exec knip
fi
if [ -n "$styles" ]; then
  echo "$styles" | tr '\n' '\0' | xargs -0 pnpm exec stylelint --allow-empty-input
fi
if [ -n "$existing" ]; then
  echo "$existing" | tr '\n' '\0' | xargs -0 pnpm exec prettier --check --ignore-unknown
fi
if echo "$existing" | grep -qE '^(apps/web/src/|packages/core/src/(settings|ui-data)/|apps/android/app/src/main/java/)'; then
  node scripts/android-words.mjs
fi
if echo "$existing" | grep -qE '^(apps/(web|desktop)/src/|packages/(ui|editor)/src/|apps/android/contract/analytics)'; then
  node scripts/analytics-names.mjs
fi
if echo "$existing" | grep -q '^apps/desktop/src/'; then
  node scripts/import-cycles.mjs
fi
if echo "$existing" | grep -qE '\.kts?$'; then
  task lint:kotlin lint:conventions
elif echo "$existing" | grep -qE '^apps/android/contract/analytics(-catalogue)?-v1\.json$'; then
  task lint:conventions
fi

# Typecheck and tests: the changed packages and their dependents. pnpm compares against the ref
# itself; untracked files count through the package they sit in, found here.
filters="--filter=...[$base]"
for pkg in $packages; do
  filters="$filters --filter=...{./$pkg}"
done
# A change outside every package selects the root project, which has no scripts, so these
# run the script where it exists (`run --if-present`) rather than exec it in every project.
# shellcheck disable=SC2086
pnpm -r --workspace-concurrency=2 $filters run --if-present typecheck
# shellcheck disable=SC2086
selected="$(pnpm list -r --depth -1 --parseable $filters 2>/dev/null | grep -vxF "$PWD" | wc -l | tr -d ' ')"
if [ "$selected" -gt "${PENMOSS_CHECK_LIGHT_PACKAGES:-2}" ]; then
  echo "[check:changed] unit tests of $selected packages: waiting for a heavy-job slot"
  # shellcheck disable=SC2086
  sh scripts/heavy.sh check:changed pnpm -r --workspace-concurrency=1 $filters run --if-present test
else
  # shellcheck disable=SC2086
  pnpm -r --workspace-concurrency=1 $filters run --if-present test
fi

if echo "$changed" | grep -q '^\.github/'; then
  task releases:test workflows:test ci:lint
fi
tests=''
for script in $(echo "$changed" | grep -E '^scripts/[^/]+\.mjs$' | grep -v '\.test\.mjs$' || true); do
  test_file="${script%.mjs}.test.mjs"
  if [ -f "$test_file" ]; then
    tests="$tests $test_file"
  fi
done
for test_file in $(echo "$changed" | grep -E '^scripts/[^/]+\.test\.mjs$' || true); do
  if [ -f "$test_file" ]; then
    tests="$tests $test_file"
  fi
done
if [ -n "$tests" ]; then
  # shellcheck disable=SC2086
  node --test $(printf '%s\n' $tests | sort -u)
fi
if echo "$changed" | grep -q '^apps/android/play/'; then
  task android:publish:test
fi
echo '[check:changed] passed. Run `task check` before pushing.'
