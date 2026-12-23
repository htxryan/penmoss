#!/usr/bin/env bash
# CI's Android emulator (A1227, A1235): the `android-emulator` job runs the app's instrumented
# tests (apps/android/app/src/androidTest) on a headless API 37 emulator, on a GitHub-hosted Ubuntu
# runner with KVM (the x86_64 image). On a Mac (arm64) it uses the arm64-v8a image, as
# proof.sh does.
#
#   bash .github/scripts/android-emulator.sh avd    make this runner's AVD, once, in its tool cache
#   bash .github/scripts/android-emulator.sh test   boot it on emulator-5580, run the tests, kill it
#   bash .github/scripts/android-emulator.sh stop   kill this runner's emulator and adb, if left
#
# PENMOSS_EMULATOR_SHARD=<i>/<n> (1-based, as Playwright's --shard) runs the i-th of n slices of
# the tests (AndroidJUnitRunner's numShards and shardIndex): CI runs them on n runners at once.
# PENMOSS_EMULATOR_CLASS=<class[#method],…> runs only those, as AndroidJUnitRunner's `class`
# (one test on this Mac, headless, beside proof.sh's emulators).
#
# Always console port 5580 (emulator-5580) and adb server port 5050: never the ports proof.sh's
# emulators use (5560 and 5562, adb servers 5040 and 5041, docs/android.md) or the default 5037
# that Ryan's own adb uses. The ports are fixed, so runners sharing a machine take turns: `test`
# waits for a lock (PENMOSS_EMULATOR_LOCK_SECONDS, 1500) before it starts anything (a hosted
# runner gets it at once). Every adb and Gradle call names emulator-5580 (ANDROID_SERIAL), so
# another emulator, which this adb server can also see, is never touched. As proof.sh does:
# software rendering through ANGLE, and the build before the boot, since a Gradle build beside a
# software-rendered emulator stops System UI responding. On a hosted Linux runner with KVM,
# PENMOSS_EMULATOR_BUILD=1 builds the APKs while the emulator boots instead (A1748): the boot and
# the build each took over a minute one after the other, and the settling after the build answers
# any "isn't responding" the build caused before a test runs.
set -euo pipefail

PORT=5580
ADB_PORT=5050
SERIAL="emulator-$PORT"
AVD=penmoss37-ci
# The image's ABI is the machine's own, so the emulator runs it natively (with KVM on Linux).
case "${PENMOSS_EMULATOR_ARCH:-$(uname -m)}" in
  arm64 | aarch64) ABI=arm64-v8a ;;
  x86_64 | amd64) ABI=x86_64 ;;
  *)
    echo "::error::no Android system image for $(uname -m)"
    exit 1
    ;;
esac
IMAGE="system-images;android-37.0;google_apis;$ABI"
APP=app.penmoss.debug
# NoteListJankTest measures 60 fps on the Pixel (A285). Software rendering on a shared Mac says
# nothing about that, as the web e2e job leaves the @perf frame-rate budgets to local runs.
NOT_ON_CI=app.penmoss.NoteListJankTest
BOOT_SECONDS="${PENMOSS_EMULATOR_BOOT_SECONDS:-300}"
REGISTER_SECONDS="${PENMOSS_EMULATOR_REGISTER_SECONDS:-60}"
LOCK="${PENMOSS_EMULATOR_LOCK:-/tmp/penmoss-ci-emulator-$PORT.lock}"
LOCK_SECONDS="${PENMOSS_EMULATOR_LOCK_SECONDS:-1500}"
SHARD="${PENMOSS_EMULATOR_SHARD:-}"
ONLY="${PENMOSS_EMULATOR_CLASS:-}"
BUILD="${PENMOSS_EMULATOR_BUILD:-}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
LOG="${PENMOSS_EMULATOR_LOG:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}/emulator.log}"
# Settling the emulator, answering "isn't responding" dialogs, and `pause`, every fixed wait here,
# in PENMOSS_EMULATOR_TICK's seconds (A1518).
# shellcheck source=apps/android/scripts/settle.sh
. "$ROOT/apps/android/scripts/settle.sh"

say() { echo "[emulator] $*"; }
fail() {
  echo "::error::$*"
  exit 1
}

# The AVD lives in ~/.android/avd: a hosted runner is thrown away after the job.
sdk_env() {
  : "${ANDROID_HOME:?the Android SDK (.github/actions/android-sdk)}"
  export ANDROID_AVD_HOME="${ANDROID_AVD_HOME:-${HOME:?}/.android/avd}"
  export ANDROID_SERIAL="$SERIAL" ANDROID_ADB_SERVER_PORT="$ADB_PORT"
  export ANDROID_TMP="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
  ADB="$ANDROID_HOME/platform-tools/adb"
}

avd() {
  sdk_env
  if [ -f "$ANDROID_AVD_HOME/$AVD.ini" ] && [ -f "$ANDROID_AVD_HOME/$AVD.avd/config.ini" ]; then
    say "keeping $AVD in $ANDROID_AVD_HOME"
    return 0
  fi
  local avdmanager=''
  for candidate in "$ANDROID_HOME"/cmdline-tools/*/bin/avdmanager; do
    if [ -x "$candidate" ]; then avdmanager="$candidate"; fi
  done
  [ -n "$avdmanager" ] || fail "no avdmanager under $ANDROID_HOME/cmdline-tools"
  mkdir -p "$ANDROID_AVD_HOME"
  say "making $AVD from $IMAGE in $ANDROID_AVD_HOME"
  # "no" to its custom hardware profile question. A here-string, not `echo no |`: under pipefail
  # the pipe's echo died of SIGPIPE (141) whenever avdmanager exited before reading it (PEN-118).
  "$avdmanager" create avd --name "$AVD" --package "$IMAGE" --device pixel_7 --force <<< no
  # The phone proof.sh's emulators use: Pixel-sized, enough RAM for
  # software rendering.
  printf '%s\n' hw.lcd.width=1080 hw.lcd.height=2400 hw.lcd.density=420 hw.ramSize=3072 \
    hw.keyboard=yes disk.dataPartition.size=6G hw.audioInput=no hw.gps=no \
    >> "$ANDROID_AVD_HOME/$AVD.avd/config.ini"
}

emulator_pid=''
watcher=''

# Stops what `test` started: the dialog watcher, the emulator through its console, then by pid,
# then adb's server.
stop_started() {
  [ -z "$watcher" ] || kill "$watcher" 2> /dev/null || true
  stop_emulator
  "$ADB" kill-server > /dev/null 2>&1 || true
}

# Stops this job's emulator through its console, then by pid.
stop_emulator() {
  if [ -n "$emulator_pid" ]; then
    "$ADB" -s "$SERIAL" emu kill > /dev/null 2>&1 || true
    local waited=0
    while kill -0 "$emulator_pid" 2> /dev/null && [ "$waited" -lt 20 ]; do
      pause 1
      waited=$((waited + 1))
    done
    kill -KILL "$emulator_pid" 2> /dev/null || true
    say "stopped $SERIAL"
    emulator_pid=''
  fi
}

registered() {
  "$ADB" devices 2> /dev/null | grep -q "^${SERIAL}[[:space:]]"
}

booted() {
  [ "$("$ADB" -s "$SERIAL" shell getprop sys.boot_completed 2> /dev/null | tr -d '\r')" = 1 ]
}

# Builds the debug and test APKs. A build that stopped because a repository did not give it a plugin
# or library (Maven Central answers 429 or nothing now and then, with six shards at once) goes again
# a minute later, up to three times; any other failure is the build's own.
build_apks() {
  local log="${RUNNER_TEMP:-/tmp}/build-apks-$$.log" tries=0
  while :; do
    tries=$((tries + 1))
    (cd "$ROOT/apps/android" && ./gradlew --console=plain :app:assembleDebug :app:assembleDebugAndroidTest) 2>&1 | tee "$log" && return 0
    [ "$tries" -lt 3 ] && grep -qiE 'could not resolve|status code 429' "$log" || return 1
    say "the build's downloads failed; trying again in 60s ($tries of 3)"
    pause 60
  done
}

# Boots the emulator, waits for it and lets it settle (settle.sh sets `settled`). $1 is 1 on the
# first boot, which also builds the APKs when PENMOSS_EMULATOR_BUILD is 1.
boot_emulator() {
  say "booting $AVD on $SERIAL (adb server :$ADB_PORT); its log is $LOG"
  "$ANDROID_HOME/emulator/emulator" -avd "$AVD" -port "$PORT" \
    -no-window -no-audio -no-boot-anim -no-snapshot -no-metrics \
    -gpu swiftshader_indirect -feature -Vulkan -crash-report-mode disabled \
    > "$LOG" 2>&1 &
  emulator_pid=$!

  if [ "$1" = 1 ] && [ "$BUILD" = 1 ]; then
    say "building the debug and test APKs while $SERIAL boots"
    build_apks || fail "the APKs didn't build"
    kill -0 "$emulator_pid" 2> /dev/null || fail "the emulator exited while the APKs built; see $LOG"
  fi

  local waited=0
  until registered; do
    if [ "$waited" -ge "$REGISTER_SECONDS" ]; then
      # This emulator or adb doesn't announce itself: fall back to a server that scans, which
      # also sees a proof's emulator; ANDROID_SERIAL still keeps every call on this one.
      echo "::warning::$SERIAL didn't announce itself to adb in ${REGISTER_SECONDS}s; restarting adb's server with emulator scanning"
      "$ADB" kill-server > /dev/null 2>&1 || true
      "$ADB" start-server
      break
    fi
    kill -0 "$emulator_pid" 2> /dev/null || fail "the emulator exited; see $LOG"
    pause 1
    waited=$((waited + 1))
  done

  waited=0
  until booted; do
    kill -0 "$emulator_pid" 2> /dev/null || fail "the emulator exited; see $LOG"
    [ "$waited" -lt "$BOOT_SECONDS" ] || fail "$SERIAL didn't boot in ${BOOT_SECONDS}s; see $LOG"
    pause 3
    waited=$((waited + 3))
  done
  say "booted in ${waited}s"
  for setting in window_animation_scale transition_animation_scale animator_duration_scale; do
    "$ADB" -s "$SERIAL" shell settings put global "$setting" 0
  done
  "$ADB" -s "$SERIAL" shell svc power stayon true || true
  # No "isn't responding" or crash dialogs: on a loaded runner the launcher stops responding now
  # and then, and its dialog takes the tests' focus. Without dialogs Android closes a stuck app
  # instead (the launcher comes back), and an app under test that stops responding still fails.
  # The watcher below stays, for any dialog that comes up regardless.
  "$ADB" -s "$SERIAL" shell settings put global hide_error_dialogs 1 || true
  "$ADB" -s "$SERIAL" shell wm dismiss-keyguard || true
  # Booted isn't idle: wait for the launcher to hold the focus with no "isn't responding" dialog
  # in front, as proof.sh does (PEN-97: a test timed out waiting for window focus).
  settle_device
}

run_tests() {
  sdk_env
  [ -f "$ANDROID_AVD_HOME/$AVD.ini" ] || fail "no AVD $AVD in $ANDROID_AVD_HOME: run \`$0 avd\` first"
  if command -v lsof > /dev/null; then
    local holder
    holder="$(lsof -nP -t -iTCP:"$PORT" -sTCP:LISTEN 2> /dev/null | head -n 1 || true)"
    [ -z "$holder" ] || fail "port $PORT is held by pid $holder, which this job did not start: leaving it"
  fi
  trap stop_started EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  # Whatever holds the adb port now is a CI leftover: this job holds the lock for both ports.
  "$ADB" kill-server > /dev/null 2>&1 || true
  # ADB_EMU=0: this server doesn't scan 5555-5585 for emulators, so it never connects to a
  # proof's. The emulator tells it about itself as it starts (ANDROID_ADB_SERVER_PORT).
  ADB_EMU=0 "$ADB" start-server

  boot_emulator 1
  if [ "$settled" != 1 ]; then
    # System UI can stay "not responding" for good after a boot: its dialog keeps the focus, and
    # the tests' first UiAutomation can find the dialog watcher's `uiautomator dump` holding the
    # one connection, which fails every test after it in that process. A fresh boot comes up
    # clean, so start again once rather than test on it (A1761).
    echo "::warning::$SERIAL didn't settle; starting it again"
    stop_emulator
    boot_emulator 0
    [ "$settled" = 1 ] || echo "::warning::$SERIAL didn't settle the second time either; running the tests anyway"
  fi
  # The AVD keeps the last run's app. This runner's debug key signed it, but a removed app
  # can't fail the install.
  "$ADB" -s "$SERIAL" uninstall "$APP.test" > /dev/null 2>&1 || true
  "$ADB" -s "$SERIAL" uninstall "$APP" > /dev/null 2>&1 || true

  local runner=-Pandroid.testInstrumentationRunnerArguments
  local args=("$runner.notClass=$NOT_ON_CI")
  [ -z "$ONLY" ] || args=("$runner.class=$ONLY")
  if [ -n "$SHARD" ]; then
    local index="${SHARD%/*}" count="${SHARD#*/}"
    [[ "$index" =~ ^[0-9]+$ && "$count" =~ ^[0-9]+$ && "$index" -ge 1 && "$index" -le "$count" ]] ||
      fail "PENMOSS_EMULATOR_SHARD is $SHARD: give <i>/<n>, 1 <= i <= n"
    args+=("$runner.numShards=$count" "$runner.shardIndex=$((index - 1))")
  fi
  say "instrumented tests on $SERIAL (${ONLY:-all but $NOT_ON_CI}${SHARD:+, slice $SHARD})"
  # A dialog that comes up while the tests run takes their focus too: answer it with Wait. What it
  # answered is kept, for the tests that failed meanwhile (below).
  local answered="${RUNNER_TEMP:-/tmp}/dialogs-$$.log"
  : > "$answered"
  watch_dialogs 'the tests' > >(tee -a "$answered") &
  watcher=$!
  # The tests' runner (UTP) resolves its own jars as the task starts, which the build's Gradle
  # cache doesn't hold; with six shards at once Maven Central sometimes answers 429. A run that
  # failed resolving them, before any test ran, goes again once a minute later.
  local log="${RUNNER_TEMP:-/tmp}/connected-test-$$.log" tries=0 again=0 failed
  # The budget tests' `[budget]` lines are in the device's log, which the results don't keep:
  # room for a whole run, then read after each one into budgets.txt beside the results (PEN-402).
  local budgets="$ROOT/apps/android/app/build/outputs/androidTest-results/connected/budgets.txt"
  "$ADB" -s "$SERIAL" logcat -G 16M > /dev/null 2>&1 || true
  while :; do
    tries=$((tries + 1))
    # This run's results only: an earlier run's would count as tests this one ran.
    rm -rf "$ROOT/apps/android/app/build/outputs/androidTest-results/connected/debug"
    local passed=0
    (cd "$ROOT/apps/android" && ./gradlew --console=plain :app:connectedDebugAndroidTest "${args[@]}") 2>&1 | tee "$log" && passed=1
    mkdir -p "$(dirname "$budgets")"
    "$ADB" -s "$SERIAL" logcat -d 2> /dev/null | grep -oE '\[budget\] .*' >> "$budgets" || true
    if [ "$passed" = 1 ]; then
      # Gradle says it passed even when its test runner lost the device before any test ran
      # ("device 'emulator-5580' not found"): no test ran is a failure, never a pass. Once, it
      # goes again.
      if [ "$(ran_tests)" -gt 0 ]; then
        return 0
      fi
      if [ "$tries" -lt 3 ] && grep -q 'not found' "$log"; then
        say "the test runner lost $SERIAL before any test ran; trying again ($tries of 3)"
        "$ADB" reconnect offline > /dev/null 2>&1 || true
        local waited=0
        while ! registered && [ "$waited" -lt 120 ]; do
          sleep 1
          waited=$((waited + 1))
        done
        continue
      fi
      echo "::error::no instrumented test ran on $SERIAL"
      return 1
    fi
    if [ "$tries" -lt 3 ] && grep -qE 'Could not resolve|status code 429' "$log" && ! grep -q 'Running tests on devices' "$log"; then
      say "the test runner's jars could not be downloaded; trying again in 60s ($tries of 3)"
      sleep 60
      continue
    fi
    # A dialog that came up while they ran (the launcher's "isn't responding", on a loaded runner)
    # took the tests' input and closed their menus until the watcher pressed Wait: three tests
    # failed that way in one shard (PEN-298). The tests that failed then run again, once, and
    # only then; a failure with no dialog behind it fails the job at once.
    if [ "$again" = 0 ] && [ -s "$answered" ]; then
      failed="$(failed_tests)"
      if [ -n "$failed" ]; then
        again=1
        echo "::warning::a dialog took the focus while the tests ran; running the ones that failed again, once: $failed"
        args=("$runner.class=$failed")
        : > "$answered"
        continue
      fi
    fi
    return 1
  done
}

# How many tests the last run's results hold (0 when the runner never reached the device).
ran_tests() {
  local results="$ROOT/apps/android/app/build/outputs/androidTest-results/connected/debug"
  [ -d "$results" ] || {
    echo 0
    return 0
  }
  find "$results" -name '*.xml' -exec cat {} + 2> /dev/null | grep -c '<testcase ' || true
}

# The tests that failed in the last run, as the runner's `class` argument takes them
# (`Class#method`, comma-separated), from Gradle's results.
failed_tests() {
  local results="$ROOT/apps/android/app/build/outputs/androidTest-results/connected/debug"
  [ -d "$results" ] || return 0
  find "$results" -name '*.xml' -exec cat {} + 2> /dev/null |
    sed -n -e 's/.*<testcase name="\([^"]*\)" classname="\([^"]*\)".*/T \2#\1/p' -e 's/.*<failure.*/F/p' -e 's/.*<error.*/F/p' |
    awk '/^T /{ t = $2 } /^F$/{ if (t != "" && !seen[t]++) out = out (out ? "," : "") t } END { if (out) print out }' || true
}

# Whether an adb server listens on the default port, 5037.
default_adb() { (exec 3<> /dev/tcp/127.0.0.1/5037) 2> /dev/null; }

# Gradle's test engine runs adb on the default port, 5037, whatever ANDROID_ADB_SERVER_PORT says:
# a server it starts there scans for emulators as it starts, so it finds emulator-5580, and is
# left running. The next run's engine then asks that server, which never saw the new emulator
# boot: "device 'emulator-5580' not found" (and no test ran). So a 5037 server the tests started
# is stopped after them; one that was there before is someone else's, and stays.
tests_then_tidy() {
  local before=0 status=0
  default_adb && before=1
  [ "$before" = 1 ] && say "an adb server on 5037 was already running: Gradle's test engine asks it, and it must know $SERIAL"
  run_tests || status=$?
  if [ "$before" = 0 ] && default_adb; then
    "$ADB" -P 5037 kill-server > /dev/null 2>&1 || true
  fi
  return "$status"
}

# The lock: one CI emulator on this Mac at a time, since every runner uses the same two ports.
locked() {
  if [ "${PENMOSS_EMULATOR_LOCKED:-}" = 1 ]; then
    tests_then_tidy
  elif command -v lockf > /dev/null; then
    say "waiting for $LOCK (one CI emulator on this Mac at a time, up to ${LOCK_SECONDS}s)"
    PENMOSS_EMULATOR_LOCKED=1 exec lockf -k -t "$LOCK_SECONDS" "$LOCK" bash "$0" test
  elif command -v flock > /dev/null; then
    say "waiting for $LOCK (one CI emulator on this machine at a time, up to ${LOCK_SECONDS}s)"
    PENMOSS_EMULATOR_LOCKED=1 exec flock -w "$LOCK_SECONDS" "$LOCK" bash "$0" test
  else
    fail 'neither lockf nor flock is installed'
  fi
}

# For the job's last step, which runs even when the job is cancelled: this runner's emulator and
# adb only. Another runner's SDK is in its own tool cache, so its emulator never matches.
stop() {
  [ -n "${ANDROID_HOME:-}" ] || return 0
  # Only an SDK in a runner's tool cache: never someone's own SDK and the emulators it runs.
  case "$ANDROID_HOME" in
    "${RUNNER_TOOL_CACHE:-/nonexistent}"/*) ;;
    *)
      say "$ANDROID_HOME isn't in this runner's tool cache: stopping nothing"
      return 0
      ;;
  esac
  local pattern
  for pattern in "$ANDROID_HOME/emulator/" "$ANDROID_HOME/platform-tools/adb"; do
    if pkill -TERM -f "$pattern" 2> /dev/null; then
      say "stopped what was left of $pattern"
      pause 2
      pkill -KILL -f "$pattern" 2> /dev/null || true
    fi
  done
  return 0
}

case "${1:-}" in
  avd) avd ;;
  test) locked ;;
  stop) stop ;;
  *)
    echo "usage: $0 avd | test | stop" >&2
    exit 2
    ;;
esac
