// penmoss.app's Mac screenshots from the demo notebook (T80.9, A1210, A1797): `task
// site:screenshots`. The real Mac app, built from this checkout, in the test VM (never on this
// screen, W10), each shot its whole window as macOS draws it, title bar and traffic lights
// included:
//
// 1. screenshots.spec.ts's "the demo repository" plays site/demo into a bare repository at
//    site/.mac-shots/demo.git, with its notes' ids beside it.
// 2. scripts/vm/desktop-test.sh runs apps/desktop/test/e2e/site-shots.spec.ts there
//    (`--config site-shots.config.ts`), which opens it in the app and captures each shot with
//    `screencapture -l` at 2880×1800, light and dark.
// 3. Each PNG is encoded as WebP within 200 KB (scripts/webp.mjs) into site/public/img.
//
// The Android app's shots are scripts/android-shots.mjs's.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IMG_DIR, imageProblems, MAC } from './images.mjs';
import { encode } from './webp.mjs';

const SITE = fileURLToPath(new URL('../', import.meta.url));
const ROOT = path.join(SITE, '..');
const REPO = path.join(SITE, '.mac-shots', 'demo.git');
const PNG = path.join(ROOT, 'test-results', 'vm', 'test-results', 'site-shots');

/** @param {string} what @param {string} command @param {string[]} args @param {object} options */
function run(what, command, args, options) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.status !== 0) throw new Error(`${what} failed (see above).`);
}

rmSync(path.dirname(REPO), { recursive: true, force: true });
mkdirSync(path.dirname(REPO), { recursive: true });
run(
  'Playing the demo repository',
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
  { cwd: SITE, env: { ...process.env, PENMOSS_DEMO_REPO: REPO } },
);
rmSync(PNG, { recursive: true, force: true });
run(
  'The Mac app in the test VM',
  'sh',
  ['scripts/vm/desktop-test.sh', '--config', 'site-shots.config.ts'],
  {
    cwd: ROOT,
  },
);

const images = await encode(PNG, MAC);
mkdirSync(IMG_DIR, { recursive: true });
for (const [name, { bytes, quality }] of images) {
  writeFileSync(path.join(IMG_DIR, name), bytes);
  console.log(`${name.padEnd(20)} ${String(bytes.length).padStart(7)} bytes  q${quality}`);
}
const problems = imageProblems(IMG_DIR, [MAC]);
for (const problem of problems) console.error(problem);
if (problems.length > 0) process.exitCode = 1;
rmSync(path.dirname(REPO), { recursive: true, force: true });
