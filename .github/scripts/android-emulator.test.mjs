// CI's Android emulator (F9, A1227): .github/scripts/android-emulator.sh against a stub adb,
// emulator, avdmanager and Gradle that log their calls, and the `android-emulator` job in ci.yml.
// Part of `task workflows:test`. Nothing here starts a real emulator.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseWorkflow } from './workflow-yaml.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(here, 'android-emulator.sh');
const CI = path.join(here, '..', 'workflows', 'ci.yml');
const SETTLE = path.join(here, '..', '..', 'apps', 'android', 'scripts', 'settle.sh');

const ADB = `#!/bin/sh
echo "adb $*" >>"$STUB_LOG"
echo "adb-env ANDROID_SERIAL=$ANDROID_SERIAL ANDROID_ADB_SERVER_PORT=$ANDROID_ADB_SERVER_PORT ADB_EMU=\${ADB_EMU:-}" >>"$STUB_LOG"
alive() { [ -f "$STUB_DIR/emulator.pid" ] && kill -0 "$(cat "$STUB_DIR/emulator.pid")" 2>/dev/null; }
case "$1" in
  start-server) [ "\${ADB_EMU:-}" = 0 ] && touch "$STUB_DIR/quiet-server" || rm -f "$STUB_DIR/quiet-server"; exit 0 ;;
  kill-server) exit 0 ;;
  devices)
    echo 'List of devices attached'
    if alive && { [ -z "\${STUB_NEVER_ANNOUNCES:-}" ] || [ ! -f "$STUB_DIR/quiet-server" ]; }; then
      printf 'emulator-5580\\tdevice\\n'
    fi
    exit 0 ;;
esac
[ "$1" = -s ] && shift 2
case "$1 $2" in
  'shell getprop') if alive && [ -z "\${STUB_NEVER_BOOTS:-}" ]; then echo 1; else echo 0; fi ;;
  'shell dumpsys')
    # STUB_ANR_LOOKS: how many looks see System UI's "isn't responding" dialog first.
    # STUB_ANR_FIRST_BOOT: the first boot's System UI never answers again; the next one does.
    n="$(cat "$STUB_DIR/anr" 2>/dev/null || echo "\${STUB_ANR_LOOKS:-0}")"
    if [ -n "\${STUB_ANR_FIRST_BOOT:-}" ] && [ "$(cat "$STUB_DIR/boots")" = 1 ]; then
      echo '  mCurrentFocus=Window{1 u0 Application Not Responding: com.android.systemui}'
    elif [ "$n" -gt 0 ]; then
      echo $((n - 1)) >"$STUB_DIR/anr"
      echo '  mCurrentFocus=Window{1 u0 Application Not Responding: com.android.systemui}'
    else
      # A look that sees no dialog writes nothing: one that wrote 0 here could land just after a
      # stub test run brought the dialog up (below), and put it away unseen.
      echo '  mCurrentFocus=Window{2 u0 com.google.android.apps.nexuslauncher/.NexusLauncherActivity}'
    fi ;;
  'exec-out cat') echo '<node resource-id="android:id/aerr_wait" bounds="[100,200][300,400]" />' ;;
  'emu kill') kill "$(cat "$STUB_DIR/emulator.pid")" 2>/dev/null ;;
esac
exit 0
`;
const EMULATOR = `#!/bin/sh
echo "emulator $*" >>"$STUB_LOG"
echo "emulator-env ANDROID_AVD_HOME=$ANDROID_AVD_HOME ANDROID_ADB_SERVER_PORT=$ANDROID_ADB_SERVER_PORT" >>"$STUB_LOG"
[ -n "\${STUB_EMULATOR_DIES:-}" ] && exit 1
echo $(( $(cat "$STUB_DIR/boots" 2>/dev/null || echo 0) + 1 )) >"$STUB_DIR/boots"
echo $$ >"$STUB_DIR/emulator.pid"
exec sleep 60
`;
const AVDMANAGER = `#!/bin/sh
echo "avdmanager $*" >>"$STUB_LOG"
read -r answer || answer=''
echo "avdmanager-answer $answer" >>"$STUB_LOG"
mkdir -p "$ANDROID_AVD_HOME/penmoss37-ci.avd"
echo 'avd.ini.encoding=UTF-8' >"$ANDROID_AVD_HOME/penmoss37-ci.ini"
echo 'image.sysdir.1=system-images/android-37.0/google_apis/arm64-v8a/' >"$ANDROID_AVD_HOME/penmoss37-ci.avd/config.ini"
`;
const GRADLEW = `#!/bin/sh
echo "gradlew $*" >>"$STUB_LOG"
echo "gradle-env ANDROID_SERIAL=$ANDROID_SERIAL ANDROID_ADB_SERVER_PORT=$ANDROID_ADB_SERVER_PORT" >>"$STUB_LOG"
# STUB_DIALOG_FAILS: the first test run meets the launcher's "isn't responding" dialog and two of
# its tests fail (their results as Gradle writes them); a later run passes, unless set to "always".
# STUB_BUILD_FAILS: the build stops, saying this: on its first run, or on every one ("always: …").
case "$*" in *assembleDebugAndroidTest*)
  if [ -n "\${STUB_BUILD_FAILS:-}" ]; then
    builds=$(( $(cat "$STUB_DIR/builds" 2>/dev/null || echo 0) + 1 )); echo $builds >"$STUB_DIR/builds"
    case "$builds$STUB_BUILD_FAILS" in 1*|*always:*) echo "$STUB_BUILD_FAILS" >&2; exit 1 ;; esac
  fi ;;
esac
case "$*" in *connectedDebugAndroidTest*)
  if [ -n "\${STUB_DIALOG_FAILS:-}" ]; then
    runs=$(( $(cat "$STUB_DIR/test-runs" 2>/dev/null || echo 0) + 1 )); echo $runs >"$STUB_DIR/test-runs"
    if [ "$runs" = 1 ] || [ "$STUB_DIALOG_FAILS" = always ]; then
      # The dialog comes up, and the run lasts until the watcher has answered it and said so,
      # however long a loaded runner takes to look: up to 30 s.
      if [ "$runs" = 1 ]; then
        # In one rename, so a look never reads it half written.
        echo 2 >"$STUB_DIR/anr.new" && mv "$STUB_DIR/anr.new" "$STUB_DIR/anr"
        n=0
        while ! cat "$RUNNER_TEMP"/dialogs-*.log 2>/dev/null | grep -q 'pressed Wait' && [ $n -lt 300 ]; do sleep 0.1; n=$((n + 1)); done
      fi
      results=app/build/outputs/androidTest-results/connected/debug
      mkdir -p "$results"
      printf '%s\\n' '<testsuite>' '<testcase name="draws" classname="app.A" time="1">' '<failure>java.lang.IllegalArgumentException: Targeted input event injection</failure>' '</testcase>' '<testcase name="passes" classname="app.A" time="1"/>' '<testcase name="opens" classname="app.B" time="1">' '<failure>no menu</failure>' '</testcase>' '</testsuite>' >"$results/TEST-stub.xml"
      exit 1
    fi
  fi ;;
esac
[ -n "\${STUB_TESTS_FAIL:-}" ] && exit 1
case "$*" in *connectedDebugAndroidTest*)
  # STUB_NO_TESTS: Gradle passes though its runner lost the device before any test ran, on the
  # first run ("1") or every run ("always").
  if [ -n "\${STUB_NO_TESTS:-}" ]; then
    lost=$(( $(cat "$STUB_DIR/lost-runs" 2>/dev/null || echo 0) + 1 )); echo $lost >"$STUB_DIR/lost-runs"
    if [ "$lost" = 1 ] || [ "$STUB_NO_TESTS" = always ]; then
      echo "Stderr: 'adb: device 'emulator-5580' not found"
      exit 0
    fi
  fi
  results=app/build/outputs/androidTest-results/connected/debug
  mkdir -p "$results"
  printf '%s\\n' '<testsuite>' '<testcase name="passes" classname="app.A" time="1"/>' '</testsuite>' >"$results/TEST-stub.xml" ;;
esac
exit 0
`;

/** A checkout with the script in .github/scripts, a stub gradlew, and a stub SDK in a tool cache. */
function fixture() {
  const dir = mkdtempSync(path.join(tmpdir(), 'android-emulator-'));
  const repo = path.join(dir, 'repo');
  const toolCache = path.join(dir, '_tool');
  const sdk = path.join(toolCache, 'android-sdk');
  const avdHome = path.join(dir, '.android', 'avd');
  const stubs = path.join(dir, 'stubs');
  for (const d of [
    path.join(repo, '.github', 'scripts'),
    path.join(repo, 'apps', 'android'),
    path.join(sdk, 'platform-tools'),
    path.join(sdk, 'emulator'),
    path.join(sdk, 'cmdline-tools', '16111833', 'bin'),
    stubs,
  ])
    mkdirSync(d, { recursive: true });
  const script = path.join(repo, '.github', 'scripts', 'android-emulator.sh');
  copyFileSync(SCRIPT, script);
  mkdirSync(path.join(repo, 'apps', 'android', 'scripts'), { recursive: true });
  copyFileSync(SETTLE, path.join(repo, 'apps', 'android', 'scripts', 'settle.sh'));
  /** @param {string} file @param {string} text */
  const stub = (file, text) => {
    writeFileSync(file, text);
    chmodSync(file, 0o755);
  };
  stub(path.join(repo, 'apps', 'android', 'gradlew'), GRADLEW);
  stub(path.join(sdk, 'platform-tools', 'adb'), ADB);
  stub(path.join(sdk, 'emulator', 'emulator'), EMULATOR);
  stub(path.join(sdk, 'cmdline-tools', '16111833', 'bin', 'avdmanager'), AVDMANAGER);
  const log = path.join(dir, 'calls.log');
  const lock = path.join(dir, 'emulator.lock');
  /**
   * @param {string[]} args
   * @param {Record<string, string>} [env]
   * @returns {Promise<{ status: number | null, stdout: string, calls: string[] }>}
   */
  const run = (args, env = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn('bash', [script, ...args], {
        timeout: 60_000,
        env: {
          PATH: '/usr/bin:/bin:/usr/sbin',
          STUB_LOG: log,
          STUB_DIR: stubs,
          ANDROID_HOME: sdk,
          HOME: dir,
          RUNNER_TOOL_CACHE: toolCache,
          RUNNER_TEMP: dir,
          PENMOSS_EMULATOR_LOCK: lock,
          // One look at the launcher is enough here; CI waits for 10 s of it.
          PENMOSS_EMULATOR_QUIET_SECONDS: '1',
          // Every fixed wait at a tenth: the counts and bounds stay in ticks (A1518).
          PENMOSS_EMULATOR_TICK: '0.1',
          ...env,
        },
      });
      let stdout = '';
      child.stdout.on('data', (d) => (stdout += d.toString()));
      child.stderr.on('data', (d) => (stdout += d.toString()));
      child.on('error', reject);
      child.on('close', (status) => {
        const calls = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
        resolve({ status, stdout, calls });
      });
    });
  const makeAvd = () => run(['avd']).then(() => writeFileSync(log, ''));
  const emulatorRunning = () => {
    const pidFile = path.join(stubs, 'emulator.pid');
    if (!existsSync(pidFile)) return false;
    return spawnSync('kill', ['-0', readFileSync(pidFile, 'utf8').trim()]).status === 0;
  };
  return { dir, avdHome, lock, run, makeAvd, emulatorRunning };
}

describe('android-emulator.sh avd', () => {
  it("makes the API 37 AVD once, in the runner's tool cache", async () => {
    const f = fixture();
    const first = await f.run(['avd'], { PENMOSS_EMULATOR_ARCH: 'arm64' });
    assert.equal(first.status, 0, first.stdout);
    assert.deepEqual(
      first.calls.filter((c) => c.startsWith('avdmanager ')),
      [
        'avdmanager create avd --name penmoss37-ci --package system-images;android-37.0;google_apis;arm64-v8a --device pixel_7 --force',
      ],
    );
    const config = readFileSync(path.join(f.avdHome, 'penmoss37-ci.avd', 'config.ini'), 'utf8');
    assert.match(config, /^hw\.ramSize=3072$/m);
    assert.match(config, /^hw\.lcd\.height=2400$/m);

    const again = await f.run(['avd']);
    assert.equal(again.status, 0, again.stdout);
    assert.equal(again.calls.filter((c) => c.startsWith('avdmanager ')).length, 1);
    assert.match(again.stdout, /keeping penmoss37-ci/);
  });

  it('uses the x86_64 image on an x86_64 machine (a hosted Ubuntu runner, A1235)', async () => {
    const f = fixture();
    const r = await f.run(['avd'], { PENMOSS_EMULATOR_ARCH: 'x86_64' });
    assert.equal(r.status, 0, r.stdout);
    assert.ok(
      r.calls.includes(
        'avdmanager create avd --name penmoss37-ci --package system-images;android-37.0;google_apis;x86_64 --device pixel_7 --force',
      ),
      r.calls.join('\n'),
    );
  });

  // PEN-118: `echo no | avdmanager` failed the step with 141 when avdmanager exited first.
  it("answers avdmanager's question without a pipe that can die of SIGPIPE", async () => {
    const f = fixture();
    const r = await f.run(['avd'], { PENMOSS_EMULATOR_ARCH: 'x86_64' });
    assert.equal(r.status, 0, r.stdout);
    assert.ok(r.calls.includes('avdmanager-answer no'), r.calls.join('\n'));
    const script = readFileSync(path.join(here, 'android-emulator.sh'), 'utf8');
    assert.doesNotMatch(script, /\|\s*"\$avdmanager"/);
  });
});

describe(
  'android-emulator.sh test (adb, the emulator and Gradle stubbed)',
  { concurrency: true },
  () => {
    it('boots emulator-5580 headless, runs the tests on it alone, and kills it', async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test']);
      assert.equal(r.status, 0, r.stdout);

      const boot = r.calls.find((c) => c.startsWith('emulator '));
      assert.ok(boot, r.stdout);
      for (const flag of [
        '-avd penmoss37-ci',
        '-port 5580',
        '-no-window',
        '-no-audio',
        '-no-boot-anim',
        '-no-snapshot',
        '-gpu swiftshader_indirect',
      ])
        assert.ok(boot.includes(flag), `${boot} has ${flag}`);
      assert.ok(
        r.calls.includes(`emulator-env ANDROID_AVD_HOME=${f.avdHome} ANDROID_ADB_SERVER_PORT=5050`),
      );

      // adb's own server on 5050, started without scanning before the emulator, so it never
      // connects to a proof's emulator; every other adb call names emulator-5580.
      const adb = r.calls.filter((c) => c.startsWith('adb '));
      const start = r.calls.indexOf('adb start-server');
      assert.ok(start >= 0 && start < r.calls.indexOf(boot));
      assert.equal(
        r.calls[start + 1],
        'adb-env ANDROID_SERIAL=emulator-5580 ANDROID_ADB_SERVER_PORT=5050 ADB_EMU=0',
      );
      for (const call of adb)
        assert.ok(
          /^adb (start-server|kill-server|devices)$/.test(call) ||
            call.startsWith('adb -s emulator-5580 '),
          call,
        );
      for (const env of r.calls.filter((c) => c.startsWith('adb-env ')))
        assert.match(env, /^adb-env ANDROID_SERIAL=emulator-5580 ANDROID_ADB_SERVER_PORT=5050 /);

      // The last run's app goes first; then Gradle's instrumented tests on that serial alone.
      const gradle = r.calls.find((c) => c.startsWith('gradlew '));
      // No "isn't responding" dialog takes the tests' focus: Android closes a stuck app instead.
      const quiet = r.calls.indexOf(
        'adb -s emulator-5580 shell settings put global hide_error_dialogs 1',
      );
      assert.ok(quiet >= 0 && quiet < r.calls.indexOf(gradle), r.stdout);
      assert.equal(
        gradle,
        'gradlew --console=plain :app:connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.notClass=app.penmoss.NoteListJankTest',
      );
      assert.ok(
        r.calls.includes('gradle-env ANDROID_SERIAL=emulator-5580 ANDROID_ADB_SERVER_PORT=5050'),
      );
      assert.ok(
        r.calls.indexOf('adb -s emulator-5580 uninstall app.penmoss.debug') <
          r.calls.indexOf(gradle),
      );

      // And the emulator is killed at the end, then adb's server.
      const kill = r.calls.indexOf('adb -s emulator-5580 emu kill');
      assert.ok(kill > r.calls.indexOf(gradle));
      assert.ok(r.calls.lastIndexOf('adb kill-server') > kill);
      assert.equal(f.emulatorRunning(), false);
    });

    it('runs one slice of the tests when PENMOSS_EMULATOR_SHARD names it, and refuses a bad one', async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], { PENMOSS_EMULATOR_SHARD: '3/4' });
      assert.equal(r.status, 0, r.stdout);
      assert.equal(
        r.calls.find((c) => c.startsWith('gradlew ')),
        'gradlew --console=plain :app:connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.notClass=app.penmoss.NoteListJankTest -Pandroid.testInstrumentationRunnerArguments.numShards=4 -Pandroid.testInstrumentationRunnerArguments.shardIndex=2',
      );
      const g = fixture();
      await g.makeAvd();
      const bad = await g.run(['test'], { PENMOSS_EMULATOR_SHARD: '5/4' });
      assert.notEqual(bad.status, 0);
      assert.match(bad.stdout, /PENMOSS_EMULATOR_SHARD is 5\/4/);
    });

    it('runs only the named tests when PENMOSS_EMULATOR_CLASS names them (PEN-292)', async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], {
        PENMOSS_EMULATOR_CLASS: 'app.penmoss.git.SyncOffMainInstrumentedTest',
      });
      assert.equal(r.status, 0, r.stdout);
      assert.equal(
        r.calls.find((c) => c.startsWith('gradlew ')),
        'gradlew --console=plain :app:connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=app.penmoss.git.SyncOffMainInstrumentedTest',
      );
    });

    it("lets the emulator settle before the tests, answering System UI's dialog with Wait (PEN-97)", async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], { STUB_ANR_LOOKS: '2' });
      assert.equal(r.status, 0, r.stdout);
      const idle = r.calls.indexOf('adb -s emulator-5580 shell am wait-for-broadcast-idle');
      const tap = r.calls.indexOf('adb -s emulator-5580 shell input tap 200 300');
      const gradle = r.calls.findIndex((c) => c.startsWith('gradlew '));
      assert.ok(idle >= 0 && idle < tap && tap < gradle, r.calls.join('\n'));
      assert.match(r.stdout, /com\.android\.systemui wasn't responding after \d+s: pressed Wait/);
      assert.match(r.stdout, /\[emulator\] settled in \d+s/);
    });

    it('boots the emulator again, once, when System UI never settles, then runs the tests (A1761)', async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], {
        STUB_ANR_FIRST_BOOT: '1',
        PENMOSS_EMULATOR_SETTLE_SECONDS: '3',
        PENMOSS_EMULATOR_BUILD: '1',
      });
      assert.equal(r.status, 0, r.stdout);
      assert.match(r.stdout, /didn't settle in 3s/);
      assert.match(r.stdout, /::warning::emulator-5580 didn't settle; starting it again/);
      const boots = r.calls.flatMap((c, i) => (c.startsWith('emulator ') ? [i] : []));
      const kill = r.calls.indexOf('adb -s emulator-5580 emu kill');
      const tests = r.calls.findIndex((c) => c.includes(':app:connectedDebugAndroidTest'));
      assert.equal(boots.length, 2, r.calls.join('\n'));
      assert.ok(boots[0] < kill && kill < boots[1] && boots[1] < tests, r.calls.join('\n'));
      // The APKs build once, beside the first boot.
      assert.equal(r.calls.filter((c) => c.includes(':app:assembleDebug ')).length, 1);
      assert.match(r.stdout, /\[emulator\] settled in \d+s/);
      assert.doesNotMatch(r.stdout, /the second time either/);
    });

    it('boots again as soon as Wait has not helped three times, not after the whole settle (A1804)', async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], { STUB_ANR_FIRST_BOOT: '1' });
      assert.equal(r.status, 0, r.stdout);
      assert.match(r.stdout, /didn't settle: its dialog came back after 3 presses of Wait/);
      assert.doesNotMatch(r.stdout, /didn't settle in \d+s/);
      assert.match(r.stdout, /::warning::emulator-5580 didn't settle; starting it again/);
      const boots = r.calls.flatMap((c, i) => (c.startsWith('emulator ') ? [i] : []));
      assert.equal(boots.length, 2, r.calls.join('\n'));
      const taps = r.calls.slice(boots[0], boots[1]).filter((c) => c.includes('shell input tap'));
      assert.equal(taps.length, 3, r.calls.join('\n'));
      assert.match(r.stdout, /\[emulator\] settled in \d+s/);
    });

    it("uses 5580 and adb's 5050 even when a proof's settings are in the environment", async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], {
        PENMOSS_EMULATOR_PORT: '5560',
        ANDROID_SERIAL: 'emulator-5560',
        ANDROID_ADB_SERVER_PORT: '5040',
        PENMOSS_AVD: 'penmoss37-proof1',
      });
      assert.equal(r.status, 0, r.stdout);
      assert.ok(
        r.calls.find((c) => c.startsWith('emulator '))?.includes('-avd penmoss37-ci -port 5580 '),
      );
      const calls = r.calls.map((c) => c.replaceAll(f.dir, '<fixture>'));
      assert.equal(calls.filter((c) => /5560|5040|proof1/.test(c)).length, 0, calls.join('\n'));
    });

    it('fails when a test fails, and still kills the emulator', async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], { STUB_TESTS_FAIL: '1' });
      assert.notEqual(r.status, 0);
      // No dialog came up: a failure is the tests', and they don't run again.
      assert.equal(r.calls.filter((c) => c.includes(':app:connectedDebugAndroidTest')).length, 1);
      assert.ok(r.calls.includes('adb -s emulator-5580 emu kill'));
      assert.equal(f.emulatorRunning(), false);
    });

    it('builds again when a repository did not give it a plugin, and only then', async () => {
      const builds = (/** @type {string[]} */ calls) =>
        calls.filter((call) => /^gradlew .*assembleDebugAndroidTest/.test(call)).length;
      const missing =
        "Plugin Repositories (could not resolve plugin artifact 'org.jetbrains.kotlin.jvm')";
      for (const [says, status, count] of /** @type {const} */ ([
        [missing, 0, 2],
        [`always: ${missing}`, 1, 3],
        ['e: Transfer.kt:246:18 Unresolved reference', 1, 1],
      ])) {
        const f = fixture();
        await f.makeAvd();
        const result = await f.run(['test'], {
          PENMOSS_EMULATOR_BUILD: '1',
          PENMOSS_EMULATOR_TICK: '0.01',
          STUB_BUILD_FAILS: says,
        });
        assert.equal(result.status, status, result.stdout);
        assert.equal(builds(result.calls), count, says);
        assert.equal(f.emulatorRunning(), false);
      }
    });

    it('runs the tests that failed again, once, when a dialog took the focus while they ran (PEN-298)', async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], { STUB_DIALOG_FAILS: '1' });
      assert.equal(r.status, 0, r.stdout);
      assert.match(r.stdout, /wasn't responding during the tests: pressed Wait/);
      const runs = r.calls.filter((c) => c.includes(':app:connectedDebugAndroidTest'));
      assert.equal(runs.length, 2, r.calls.join('\n'));
      assert.match(
        runs[1],
        /-Pandroid\.testInstrumentationRunnerArguments\.class=app\.A#draws,app\.B#opens$/,
      );
      assert.match(r.stdout, /::warning::a dialog took the focus while the tests ran/);
    });

    it('fails when no test ran though Gradle says it passed, after trying again', async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], { STUB_NO_TESTS: 'always' });
      assert.notEqual(r.status, 0);
      assert.match(r.stdout, /::error::no instrumented test ran on emulator-5580/);
      assert.equal(r.calls.filter((c) => c.includes(':app:connectedDebugAndroidTest')).length, 3);
      assert.equal(f.emulatorRunning(), false);
    });

    it('runs the tests again when the runner lost the device before any ran', async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], { STUB_NO_TESTS: '1' });
      assert.equal(r.status, 0, r.stdout);
      assert.match(r.stdout, /lost emulator-5580 before any test ran/);
      assert.equal(r.calls.filter((c) => c.includes(':app:connectedDebugAndroidTest')).length, 2);
    });

    it('fails when the tests fail again after the dialog, and never runs them a third time', async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], { STUB_DIALOG_FAILS: 'always' });
      assert.notEqual(r.status, 0);
      assert.equal(r.calls.filter((c) => c.includes(':app:connectedDebugAndroidTest')).length, 2);
    });

    it('gives up on a boot after its bound, and kills the emulator', async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], {
        STUB_NEVER_BOOTS: '1',
        PENMOSS_EMULATOR_BOOT_SECONDS: '3',
      });
      assert.notEqual(r.status, 0);
      assert.match(r.stdout, /emulator-5580 didn't boot in 3s/);
      assert.equal(r.calls.filter((c) => c.startsWith('gradlew ')).length, 0);
      assert.ok(r.calls.includes('adb -s emulator-5580 emu kill'));
      assert.equal(f.emulatorRunning(), false);
    });

    it('says so when the emulator exits, pointing at its log', async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], { STUB_EMULATOR_DIES: '1' });
      assert.notEqual(r.status, 0);
      assert.match(r.stdout, /the emulator exited; see .*emulator\.log/);
      assert.equal(r.calls.filter((c) => c.startsWith('gradlew ')).length, 0);
    });

    it("falls back to a scanning adb server when the emulator doesn't announce itself", async () => {
      const f = fixture();
      await f.makeAvd();
      const r = await f.run(['test'], {
        STUB_NEVER_ANNOUNCES: '1',
        PENMOSS_EMULATOR_REGISTER_SECONDS: '1',
      });
      assert.equal(r.status, 0, r.stdout);
      assert.match(r.stdout, /didn't announce itself/);
      const starts = r.calls.flatMap((c, i) => (c === 'adb start-server' ? [r.calls[i + 1]] : []));
      assert.deepEqual(starts, [
        'adb-env ANDROID_SERIAL=emulator-5580 ANDROID_ADB_SERVER_PORT=5050 ADB_EMU=0',
        'adb-env ANDROID_SERIAL=emulator-5580 ANDROID_ADB_SERVER_PORT=5050 ADB_EMU=',
      ]);
      assert.ok(r.calls.some((c) => c.startsWith('gradlew ')));
    });

    it('needs the AVD first', async () => {
      const r = await fixture().run(['test']);
      assert.notEqual(r.status, 0);
      assert.match(r.stdout, /no AVD penmoss37-ci/);
      assert.equal(r.calls.filter((c) => c.startsWith('emulator ')).length, 0);
    });

    it("waits for another runner's emulator job, and starts nothing when the wait runs out", async () => {
      const f = fixture();
      await f.makeAvd();
      const lockTool = ['lockf', 'flock'].find(
        (t) => spawnSync('sh', ['-c', `command -v ${t}`]).status === 0,
      );
      assert.ok(lockTool, 'lockf (macOS) or flock (Linux) is installed');
      // Another runner's job holds the lock for a few seconds.
      const holder = spawn(
        lockTool,
        lockTool === 'lockf' ? ['-k', f.lock, 'sleep', '5'] : [f.lock, 'sleep', '5'],
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      const r = await f.run(['test'], { PENMOSS_EMULATOR_LOCK_SECONDS: '1' });
      holder.kill();
      assert.notEqual(r.status, 0);
      assert.match(r.stdout, /waiting for .*emulator\.lock/);
      assert.equal(
        r.calls.filter((c) => c.startsWith('emulator ') || c.startsWith('adb ')).length,
        0,
      );
    });
  },
);

describe('android-emulator.sh stop', () => {
  it("stops nothing outside a runner's tool cache", async () => {
    const f = fixture();
    const r = await f.run(['stop'], {
      ANDROID_HOME: path.join(f.dir, 'Library', 'Android', 'sdk'),
    });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /isn't in this runner's tool cache: stopping nothing/);
  });

  it('is a no-op without an SDK (a job that failed before installing it)', async () => {
    const r = await fixture().run(['stop'], { ANDROID_HOME: '' });
    assert.equal(r.status, 0);
  });
});

describe("ci.yml's android-emulator jobs", () => {
  const workflow = parseWorkflow(readFileSync(CI, 'utf8'), 'ci.yml');
  const job = workflow.jobs.find((j) => j.name === 'android-emulator-shard');
  const check = workflow.jobs.find((j) => j.name === 'android-emulator');
  const text = readFileSync(CI, 'utf8');
  const body = text.slice(text.indexOf('\n  android-emulator-shard:\n'));
  const own = body.slice(0, body.slice(1).search(/\n {2}[\w-]+:\n/) + 1);

  it('runs on hosted Ubuntu runners when pick says Android changed (A1235), a slice of the tests on each (A1742)', () => {
    assert.ok(job);
    assert.equal(job.runsOn, 'ubuntu-latest');
    assert.equal(job.if, "needs.pick.outputs.android-app == 'true'");
    assert.match(own, /\n {4}needs: pick\n/);
    assert.match(own, /\n {8}shard: \[1, 2, 3, 4, 5, 6\]\n/);
    assert.match(own, /PENMOSS_EMULATOR_SHARD: \$\{\{ matrix\.shard \}\}\/6\n/);
  });

  it('keeps the required check, which passes only when every shard did (A1723)', () => {
    assert.ok(check);
    assert.equal(check.title, 'Android app on an emulator (instrumented tests)');
    assert.ok(check.needs.includes('android-emulator-shard'));
    assert.equal(check.if, "always() && needs.pick.outputs.android-app == 'true'");
  });

  it('enables KVM, makes the AVD and the editor, builds while it boots, and always stops the emulator', () => {
    const at = (/** @type {string} */ s) => {
      const i = own.indexOf(s);
      assert.ok(i >= 0, `the job has ${s}`);
      return i;
    };
    const kvm = at('udevadm trigger --name-match=kvm');
    const sdk = at('system-images;android-37.0;google_apis;x86_64');
    assert.ok(kvm < sdk);
    const avd = at('android-emulator.sh avd');
    const editor = at('task android:editor');
    const tests = at('android-emulator.sh test');
    const stop = at('android-emulator.sh stop');
    assert.ok(sdk < avd && avd < editor && editor < tests && tests < stop);
    // The APKs build while the emulator boots (A1748).
    assert.match(own.slice(tests - 400, tests), /PENMOSS_EMULATOR_BUILD: '1'/);
    assert.match(own.slice(own.lastIndexOf('- name:', stop)), /if: always\(\)/);
  });
});
