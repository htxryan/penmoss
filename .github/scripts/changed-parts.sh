#!/usr/bin/env bash
# Which parts of the repository a change touches (A1095), and whether it changes what ships
# (A1349). CI's `pick` job lists the changed files (a pull request's files, or a push's
# compare) and pipes them here, one per line; each test job runs only for its part.
#
#   changed-parts.sh [--all] < files     prints check=, web=, android=, desktop=, site=, factory=,
#                                        browser=, ships=
#
# `factory` is the software factory (tools/factory), whose Factory UI job runs its page check in
# headless Chromium (A1519). `browser` is the browser app end to end, the relay serving the web
# app at /app (A1718): the web app's part, the relay, and the UI audit it runs. `--all` (a list GitHub couldn't give or truncated) turns every part
# on. `ships` says whether the Mac app or the APK is built from something that changed: app and
# package source, their build configuration, or the lockfile. CI, Taskfile and lint changes,
# tests and docs never ship, so a merge of only those builds and tests but publishes no new
# Alpha build (PEN-128). Each file runs only the jobs that use it (A1727): the Taskfile is split
# by area in taskfiles/, and only ci.yml and the setup every job runs turn on every job.
set -euo pipefail

all=false
[ "${1:-}" = --all ] && all=true

check=false web=false android=false desktop=false site=false factory=false browser=false ships=false
if [ "$all" = true ]; then
  check=true web=true android=true desktop=true site=true factory=true browser=true ships=true
else
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    # penmoss.app (T80.15, R13): the Astro site and its docs get the Site job.
    case "$f" in
      site/*) site=true ;;
    esac
    # Docs and the site change no job; markdown neither, except the test
    # fixtures.
    case "$f" in
      docs/* | site/* | .claude/*) continue ;;
      */test/*) ;;
      *.md) continue ;;
    esac
    case "$f" in
      # Shared: everything builds from these. Only the lockfile changes what ships.
      pnpm-lock.yaml)
        check=true web=true android=true desktop=true site=true factory=true ships=true ;;
      .github/workflows/ci.yml | .github/actions/setup/* | package.json | pnpm-workspace.yaml | \
        tsconfig.base.json | .node-version | .npmrc)
        check=true web=true android=true desktop=true site=true factory=true ;;
      # The Taskfile, by area (A1727): each job runs only the tasks in its own file, and Check
      # reads them all (`task check`), so a broken one fails there. The root file is the checks.
      taskfiles/web.yml) check=true web=true ;;
      taskfiles/desktop.yml) check=true desktop=true ;;
      taskfiles/android.yml) check=true android=true ;;
      taskfiles/site.yml) check=true site=true ;;
      taskfiles/relay.yml) check=true browser=true ;;
      # The Playwright setup the web, site, factory and browser app jobs share.
      .github/actions/browser-suite/*) check=true web=true site=true factory=true browser=true ;;
      # The Android SDK and toolchain, and the emulator's script: the Android jobs.
      .github/actions/android-* | .github/scripts/android-emulator.*) check=true android=true ;;
      # The test ports every Playwright suite takes (scripts/ports.mjs, A1129).
      scripts/ports.* | scripts/checkout-ports.*) check=true web=true desktop=true site=true factory=true ;;
      # The Android app's Lucide icons, written by android:editor.
      scripts/lucide-android.mjs) check=true android=true ;;
      # Packages the web app, the Android editor and the Mac app all bundle.
      packages/core/* | packages/editor/* | packages/git-notebook/* | packages/model/* | packages/ui/*)
        check=true web=true android=true desktop=true ;;
      # The web app's source is also the Android editor's and the Mac app's.
      apps/web/*) check=true web=true android=true desktop=true ;;
      # Plug-ins (PEN-296): the shipped ones (Pages, Excalidraw), the plug-in system and its
      # frames' runner. The web app, the Android editor and the Mac app all bundle them.
      plugins/* | packages/plugins/* | packages/plugin-runner/*)
        check=true web=true android=true desktop=true ;;
      # The CLI ships inside the Mac app, and so does search by meaning (D59).
      packages/cli/* | packages/embed/*) check=true desktop=true ;;
      apps/desktop/*) check=true desktop=true ;;
      # The Android editor page and the Play script are JavaScript: Check lints and tests them.
      apps/android/editor/* | apps/android/play/*) check=true android=true ;;
      # Kotlin and Gradle: only the Android job.
      apps/android/*) android=true ;;
      # The UI audit the browser app's suite runs on every screen, and the factory's (A1718).
      tools/factory/sandbox/ui-audit.cjs) check=true factory=true browser=true ;;
      # The software factory: Check, and the Factory UI's page check (A1519).
      tools/factory/*) check=true factory=true ;;
      # The relay: Check, and the browser app it serves (A1718).
      apps/relay/*) check=true browser=true ;;
      # The other workflows, CI's scripts and the release actions, the root Taskfile, lint and
      # format configuration, the repository's scripts and anything else: Check alone.
      *) check=true ;;
    esac
    # What ships: the source the apps are built from, never their tests or test setup.
    case "$f" in
      */test/* | */tests/* | */e2e/* | */androidTest/* | */__tests__/* | */fixtures/* | \
        *.test.* | *.spec.* | */playwright.config.* | */vitest.config.* | */vitest.*.config.*) ;;
      apps/android/play/*) ;;
      packages/core/* | packages/editor/* | packages/git-notebook/* | packages/model/* | \
        packages/ui/* | packages/cli/* | packages/embed/* | packages/plugins/* | \
        packages/plugin-runner/* | plugins/* | apps/web/* | apps/desktop/* | apps/android/*)
        ships=true ;;
    esac
  done
fi

echo "check=$check"
echo "web=$web"
echo "android=$android"
echo "desktop=$desktop"
echo "site=$site"
echo "factory=$factory"
# Whatever the web app's part runs, the browser app's suite runs too.
if [ "$web" = true ]; then browser=true; fi
echo "browser=$browser"
echo "ships=$ships"
