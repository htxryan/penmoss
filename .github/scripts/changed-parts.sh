#!/usr/bin/env bash
# Which parts of the repository a change touches (A1095), and whether it changes what ships
# (A1349). CI's `pick` job lists the changed files (a pull request's files, or a push's
# compare) and pipes them here, one per line; each test job runs only for its part.
#
#   changed-parts.sh [--all] < files     prints check=, web=, android=, desktop=, site=, browser=,
#                                        extension=, dashboard=, ships=
#
# `browser` is the browser app end to end, the relay serving the web app at /app (A1718): the
# web app's part, the relay, and the UI audit it runs. `dashboard` is the usage dashboard's suite
# (PEN-137), which the same job runs (PEN-402): the dashboard, the analytics it reads, and the web
# app's part, whose components it renders. `--all` (a list GitHub couldn't give or
# truncated) turns every part on. `ships` says whether the Mac app or the APK is built from something that changed: app and
# package source, their build configuration, or the lockfile. CI, Taskfile and lint changes,
# tests and docs never ship, so a merge of only those builds and tests but publishes no new
# Alpha build (PEN-128). Each file runs only the jobs that use it (A1727): the Taskfile is split
# by area in taskfiles/, and only ci.yml and the setup every job runs turn on every job.
set -euo pipefail

all=false
[ "${1:-}" = --all ] && all=true

check=false web=false android=false desktop=false site=false browser=false extension=false
dashboard=false ships=false
if [ "$all" = true ]; then
  check=true web=true android=true desktop=true site=true browser=true extension=true
  dashboard=true ships=true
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
        check=true web=true android=true desktop=true site=true extension=true ships=true ;;
      .github/workflows/ci.yml | .github/actions/setup/* | package.json | pnpm-workspace.yaml | \
        tsconfig.base.json | .node-version | .npmrc)
        check=true web=true android=true desktop=true site=true extension=true ;;
      # The Taskfile, by area (A1727): each job runs only the tasks in its own file, and Check
      # reads them all (`task check`), so a broken one fails there. The root file is the checks.
      taskfiles/web.yml) check=true web=true ;;
      taskfiles/desktop.yml) check=true desktop=true ;;
      taskfiles/android.yml) check=true android=true ;;
      taskfiles/site.yml) check=true site=true ;;
      taskfiles/relay.yml) check=true browser=true ;;
      taskfiles/extension.yml) check=true extension=true ;;
      taskfiles/telemetry.yml) check=true dashboard=true ;;
      # The Playwright setup the web, site, browser app and extension jobs share.
      .github/actions/browser-suite/*)
        check=true web=true site=true browser=true extension=true dashboard=true ;;
      # The Android SDK and toolchain, and the emulator's script: the Android jobs.
      .github/actions/android-* | .github/scripts/android-emulator.*) check=true android=true ;;
      # The test ports every Playwright suite takes (scripts/ports.mjs, A1129).
      scripts/ports.* | scripts/checkout-ports.*) check=true web=true desktop=true site=true ;;
      # The Android app's Lucide icons, written by android:editor.
      scripts/lucide-android.mjs) check=true android=true ;;
      # Packages the web app, the Android editor, the Mac app and the browser extension all bundle.
      packages/analytics/* | packages/core/* | packages/editor/* | packages/git-notebook/* | \
        packages/host-api/* | packages/model/* | packages/ui/*)
        check=true web=true android=true desktop=true extension=true ;;
      # Private shared test helpers used across packages and apps (never ships).
      packages/test-kit/*)
        check=true web=true android=true desktop=true extension=true browser=true dashboard=true ;;
      # Repository ESLint rules (@penmoss/lint): Check alone (never ships).
      packages/lint/*) check=true ;;
      # The web app's source is also the Android editor's, the Mac app's and the extension's.
      apps/web/*) check=true web=true android=true desktop=true extension=true ;;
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
      # The UI audit the web app's and the browser app's suites run on every screen (A1718).
      scripts/ui-audit.cjs | scripts/title-case.cjs) check=true web=true browser=true ;;
      # The relay: Check, and the browser app it serves (A1718).
      apps/relay/*) check=true browser=true ;;
      # The browser extension (PEN-254): Check, and the extension build + headless Chromium suite.
      apps/extension/*) check=true extension=true ;;
      # Usage analytics and its dashboard (PEN-137): Check, and the dashboard's suite.
      apps/telemetry/* | apps/telemetry-dashboard/*) check=true dashboard=true ;;
      # The other workflows, CI's scripts and the release actions, the root Taskfile, lint and
      # format configuration, the repository's scripts and anything else: Check alone.
      *) check=true ;;
    esac
    # What ships: the source the apps are built from, never their tests or test setup.
    case "$f" in
      */test/* | */tests/* | */e2e/* | */androidTest/* | */__tests__/* | */fixtures/* | \
        *.test.* | *.spec.* | */playwright.config.* | */vitest.config.* | */vitest.*.config.*) ;;
      apps/android/play/*) ;;
      packages/analytics/* | packages/core/* | packages/editor/* | packages/git-notebook/* | \
        packages/host-api/* | packages/model/* | packages/ui/* | packages/cli/* | \
        packages/embed/* | packages/plugins/* | packages/plugin-runner/* | plugins/* | \
        apps/web/* | apps/desktop/* | apps/android/*)
        ships=true ;;
    esac
  done
fi

echo "check=$check"
echo "web=$web"
echo "android=$android"
echo "desktop=$desktop"
echo "site=$site"
# Whatever the web app's part runs, the browser app's suite and the dashboard's run too.
if [ "$web" = true ]; then browser=true dashboard=true; fi
echo "browser=$browser"
echo "extension=$extension"
echo "dashboard=$dashboard"
echo "ships=$ships"
