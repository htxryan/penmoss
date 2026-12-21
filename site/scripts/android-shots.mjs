// penmoss.app's Android screenshots (A1797): `task site:screenshots:android`.
//
//   node scripts/android-shots.mjs   regenerate site/public/img/android-<shot>-<scheme>.webp
//
// Each is the same feature as one of the Mac's shots (screenshots.mjs), in the real Android
// app, with the same demo notebook:
//
// 1. screenshots.spec.ts's "the demo repository" plays site/demo into a bare repository, zipped.
// 2. A headless emulator (-no-window, so nothing opens on this Mac: W10) boots the AVD
//    PENMOSS_AVD (penmoss37, a Pixel 8) on PENMOSS_EMULATOR_PORT (5590). With ANDROID_SERIAL
//    set, that device is used instead and left running.
// 3. The debug app and its tests are installed (`task site:screenshots:android` builds them),
//    the clock is set to the demo's `now` in its time zone and the status bar is put in demo
//    mode, so every run draws the same screens. The keyboard is hidden after typing.
// 4. SiteShotsInstrumentedTest puts the notebook on the phone; then each shot is reached through
//    the screen, as a person would (uiautomator finds each control by its words), and taken
//    with screencap once two in a row are the same, in light and then dark.
// 5. Each PNG (1080×2400) is encoded as WebP at 720×1600 within 120 KB (webp.mjs).
//
// `PENMOSS_SHOTS_PNG=<dir>` keeps the PNGs there.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, platform, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANDROID, IMG_DIR, imageProblems, SCHEMES } from './images.mjs';
import { encode } from './webp.mjs';
import { bestEffort } from '@penmoss/core/best-effort';

const SITE = fileURLToPath(new URL('../', import.meta.url));
const ROOT = path.join(SITE, '..');
const APP = 'app.penmoss.debug';
const RUNNER = `${APP}.test/androidx.test.runner.AndroidJUnitRunner`;
const SETUP = 'app.penmoss.site.SiteShotsInstrumentedTest#theDemoNotebook';
const ZIP = '/data/local/tmp/penmoss-site-demo.zip';
const APKS = path.join(ROOT, 'apps/android/app/build/outputs/apk');

const SDK =
  process.env['ANDROID_HOME'] ??
  path.join(homedir(), platform() === 'darwin' ? 'Library/Android/sdk' : 'Android/sdk');
const AVD = process.env['PENMOSS_AVD'] ?? 'penmoss37';
const PORT = process.env['PENMOSS_EMULATOR_PORT'] ?? '5590';
const SERIAL = process.env['ANDROID_SERIAL'] ?? `emulator-${PORT}`;

const demo = JSON.parse(readFileSync(path.join(SITE, 'demo/notebook.json'), 'utf8'));

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** adb on this run's device. @param {string[]} args */
function adb(...args) {
  return execFileSync(path.join(SDK, 'platform-tools/adb'), ['-s', SERIAL, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** The screen now, as PNG bytes. */
function screencap() {
  return execFileSync(
    path.join(SDK, 'platform-tools/adb'),
    ['-s', SERIAL, 'exec-out', 'screencap', '-p'],
    {
      maxBuffer: 64 * 1024 * 1024,
    },
  );
}

/**
 * The controls on screen: each node's words (text or content description) and its middle.
 * @returns {{ words: string, x: number, y: number }[]}
 */
function controls() {
  adb('shell', 'uiautomator', 'dump', '/sdcard/penmoss-ui.xml');
  const xml = adb('shell', 'cat', '/sdcard/penmoss-ui.xml');
  /** @type {{ words: string, x: number, y: number }[]} */
  const found = [];
  for (const [node] of xml.matchAll(/<node [^>]*>/g)) {
    const bounds = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
    if (!bounds) continue;
    const [, left, top, right, bottom] = bounds.map(Number);
    const x = Math.round(((left ?? 0) + (right ?? 0)) / 2);
    const y = Math.round(((top ?? 0) + (bottom ?? 0)) / 2);
    for (const attribute of ['text', 'content-desc']) {
      const words = new RegExp(` ${attribute}="([^"]*)"`).exec(node)?.[1];
      if (words) found.push({ words: unescape(words), x, y });
    }
  }
  return found;
}

/** XML's entities, as uiautomator writes them. @param {string} text */
function unescape(text) {
  return text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * The `nth` control that says exactly `words`, once one is on screen.
 * @param {string} words @param {number} [nth]
 */
async function find(words, nth = 0) {
  for (let tries = 0; tries < 60; tries++) {
    const match = controls().filter((control) => control.words === words)[nth];
    if (match) return match;
    await sleep(500);
  }
  throw new Error(
    `No “${words}” on screen; it shows ${controls()
      .map((c) => c.words)
      .join(' | ')}`,
  );
}

/** Taps the `nth` control that says `words`. @param {string} words @param {number} [nth] */
async function tap(words, nth = 0) {
  const { x, y } = await find(words, nth);
  adb('shell', 'input', 'tap', String(x), String(y));
  await sleep(600);
}

/** Types `text` into the field in focus, then hides the keyboard. @param {string} text */
async function type(text) {
  // Typed as the field takes focus, its first letters can be lost: typed again until it shows.
  for (let tries = 0; ; tries++) {
    await sleep(1200);
    adb('shell', 'input', 'text', text.replace(/ /g, '%s'));
    await sleep(600);
    if (controls().some((control) => control.words === text)) break;
    if (tries === 3) throw new Error(`“${text}” could not be typed.`);
    adb('shell', 'input', 'keycombination', 'KEYCODE_CTRL_LEFT', 'KEYCODE_A');
    adb('shell', 'input', 'keyevent', 'KEYCODE_DEL');
  }
  // Back hides the keyboard and leaves the screen as it is.
  for (
    let tries = 0;
    tries < 10 && /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'));
    tries++
  ) {
    if (tries === 0) adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    await sleep(500);
  }
}

/** Back to the notebook's Home, where every shot starts. */
async function home() {
  for (let presses = 0; presses < 8; presses++) {
    const words = controls().map((control) => control.words);
    if (words.includes('Open Menu') && words.includes('Capture')) return;
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    await sleep(700);
  }
  adb('shell', 'am', 'start', '-W', '-n', `${APP}/app.penmoss.ui.MainActivity`);
  await find('Capture');
}

/** The screen once two screencaps in a row are the same: whatever was moving has settled. */
async function still() {
  let last = screencap();
  for (let tries = 0; tries < 30; tries++) {
    await sleep(400);
    const next = screencap();
    if (next.equals(last)) return next;
    last = next;
  }
  throw new Error('The screen never settled.');
}

/** Each shot: how to reach it from Home, and its name. */
const SHOTS = /** @type {const} */ ([
  {
    // Write: the design note, with Insert a Block open (the Mac's slash menu).
    name: 'insert',
    reach: async () => {
      await tap('Projects');
      await tap('Driftwood');
      await tap('Feed parser design');
      await find('Insert a Block');
      await sleep(1500);
      await tap('Insert a Block');
      await find('Search blocks');
    },
  },
  {
    // Capture: Capture to Penmoss, on the Mac's thought and link.
    name: 'capture',
    reach: async () => {
      await tap('Capture');
      await tap('What’s on your mind?');
      await type('Ask Sam about the RSS edge cases https://example.com/feeds');
    },
  },
  {
    // Organize: the project's folder, its notes sorted, each with its first line.
    name: 'folder',
    reach: async () => {
      await tap('Projects');
      await tap('Driftwood');
      await find('Release notes 0.4');
    },
  },
  {
    // Find: Search on "offline", with its filters.
    name: 'search',
    reach: async () => {
      await tap('Search');
      await type('offline');
      await find('3 results');
    },
  },
  {
    // Work with agents: the release notes' History, on Claude Code's edit, line by line.
    name: 'history',
    reach: async () => {
      await tap('Projects');
      await tap('Driftwood');
      await tap('Release notes 0.4');
      await tap('Note Actions');
      await tap('Version History');
      await tap('Agent · Claude Code', 1);
      await find('Revert');
    },
  },
  {
    // Own your notes: the project note's first version, as the markdown it is.
    name: 'first-version',
    reach: async () => {
      await tap('Projects');
      await tap('Driftwood');
      await tap('Driftwood 0.4');
      await tap('Note Actions');
      await tap('Version History');
      await tap('Penmoss for Mac', 1);
      await find('Revert');
    },
  },
  {
    // Everywhere: the project note the Mac's hero shows.
    name: 'note',
    reach: async () => {
      await tap('Projects');
      await tap('Driftwood');
      await tap('Driftwood 0.4');
      await find('Insert a Block');
      await sleep(1500);
    },
  },
  {
    // Customize: Settings → Appearance, with the themes.
    name: 'appearance',
    reach: async () => {
      await tap('Open Menu');
      await tap('Settings');
      await tap('Appearance');
      await find('Moss on warm paper');
    },
  },
]);

/** Boots the AVD with no window, unless ANDROID_SERIAL names a device already running. */
async function boot() {
  if (process.env['ANDROID_SERIAL']) return null;
  const emulator = spawn(
    path.join(SDK, 'emulator/emulator'),
    [
      '-avd',
      AVD,
      '-port',
      PORT,
      '-read-only',
      '-no-window',
      '-no-audio',
      '-no-boot-anim',
      '-no-snapshot',
      '-no-metrics',
      '-gpu',
      'swiftshader_indirect',
      '-feature',
      '-Vulkan',
      '-crash-report-mode',
      'disabled',
    ],
    { stdio: 'ignore' },
  );
  for (let waited = 0; waited < 240; waited += 2) {
    await sleep(2000);
    if (bestEffort(() => adb('shell', 'getprop', 'sys.boot_completed').trim()) === '1') {
      return emulator;
    }
  }
  emulator.kill();
  throw new Error(`${AVD} did not boot in 240 s.`);
}

/** The demo repository, zipped, on the device at ZIP. @param {string} work */
function pushDemo(work) {
  const repo = path.join(work, 'demo.git');
  const played = spawnSync(
    'pnpm',
    [
      'exec',
      'playwright',
      'test',
      '--config',
      'scripts/screenshots.config.ts',
      '--grep',
      'the demo repository',
    ],
    { cwd: SITE, stdio: 'inherit', env: { ...process.env, PENMOSS_DEMO_REPO: repo } },
  );
  if (played.status !== 0) throw new Error('The demo repository could not be played (see above).');
  const zip = path.join(work, 'demo.zip');
  execFileSync('zip', ['-qr', zip, '.'], { cwd: repo });
  adb('push', zip, ZIP);
}

/** The device as every shot needs it. */
async function prepare() {
  adb('root');
  await sleep(2000);
  adb('wait-for-device');
  // An app left by another checkout is signed with its own debug key: removed first.
  for (const app of [`${APP}.test`, APP]) {
    bestEffort(() => {
      adb('uninstall', app);
    });
  }
  for (const apk of ['debug/app-debug.apk', 'androidTest/debug/app-debug-androidTest.apk']) {
    adb('install', '-r', '-t', path.join(APKS, apk));
  }
  // The demo's clock and time zone: "today" is its today.
  adb('shell', 'settings', 'put', 'global', 'auto_time', '0');
  adb('shell', 'settings', 'put', 'global', 'auto_time_zone', '0');
  adb('shell', 'setprop', 'persist.sys.timezone', demo.timeZone);
  const now = new Date(demo.now);
  const local = new Intl.DateTimeFormat('en-US', {
    timeZone: demo.timeZone,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    year: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (/** @type {string} */ type) => local.find((p) => p.type === type)?.value ?? '';
  adb(
    'shell',
    'date',
    `${part('month')}${part('day')}${part('hour')}${part('minute')}${part('year')}.00`,
  );
  // The status bar as Android's own screenshots show it.
  adb('shell', 'settings', 'put', 'global', 'sysui_demo_allowed', '1');
  const demoMode = (/** @type {string[]} */ ...extras) =>
    adb('shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', ...extras);
  demoMode('enter');
  demoMode('clock', '-e', 'hhmm', `${part('hour')}${part('minute')}`);
  demoMode('battery', '-e', 'level', '100', '-e', 'plugged', 'false');
  demoMode('network', '-e', 'wifi', 'show', '-e', 'level', '4', '-e', 'mobile', 'hide');
  demoMode('notifications', '-e', 'visible', 'false');
  const setup = adb(
    'shell',
    'am',
    'instrument',
    '-w',
    '-e',
    'penmossSiteShots',
    'true',
    '-e',
    'class',
    SETUP,
    RUNNER,
  );
  if (!/OK \(1 test\)/.test(setup))
    throw new Error(`The notebook was not put on the phone:\n${setup}`);
  adb('shell', 'am', 'start', '-W', '-n', `${APP}/app.penmoss.ui.MainActivity`);
  // Usage data: the first question the app asks.
  await tap('Don’t Share');
  await find('Capture');
}

const work = mkdtempSync(path.join(tmpdir(), 'penmoss-android-shots-'));
const png = process.env['PENMOSS_SHOTS_PNG'] ?? path.join(work, 'png');
let emulator = null;
try {
  emulator = await boot();
  pushDemo(work);
  await prepare();
  mkdirSync(png, { recursive: true });
  for (const scheme of SCHEMES) {
    adb('shell', 'cmd', 'uimode', 'night', scheme === 'dark' ? 'yes' : 'no');
    await sleep(1500);
    for (const shot of SHOTS) {
      await home();
      await shot.reach();
      writeFileSync(path.join(png, `android-${shot.name}-${scheme}.png`), await still());
      console.log(`android-${shot.name}-${scheme}`);
      // A capture typed is discarded, so the next shot starts on a clear Home.
      if (shot.name === 'capture') {
        await tap('Cancel');
        await tap('Discard');
      }
    }
  }
  const images = await encode(png, ANDROID);
  for (const [name, { bytes, quality }] of images) {
    writeFileSync(path.join(IMG_DIR, name), bytes);
    console.log(`${name.padEnd(34)} ${String(bytes.length).padStart(7)} bytes  q${quality}`);
  }
  const problems = imageProblems(IMG_DIR, [ANDROID]);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exitCode = 1;
} finally {
  emulator?.kill();
  rmSync(work, { recursive: true, force: true });
}
