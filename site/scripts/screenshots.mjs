// penmoss.app's screenshots from the demo notebook (T80.9, A1210): `task site:screenshots`.
//
//   node scripts/screenshots.mjs           regenerate site/public/img/<shot>-<scheme>.webp
//   node scripts/screenshots.mjs --check   regenerate into a temp folder and fail unless every
//                                          image is byte for byte the one in site/public/img
//
// It runs scripts/screenshots.spec.ts (the web app under Vite as the Mac app's page, through
// the web suite's stand-in for the Mac, in headless Chromium: W10), which writes PNGs at
// 2880×1800, then encodes each as WebP within 200 KB (scripts/webp.mjs). Same pixels, same
// bytes. The Android app's shots are scripts/android-shots.mjs's.
// `PENMOSS_SHOTS_PNG=<dir>` keeps the PNGs there.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IMG_DIR, imageProblems, MAC, NAMES } from './images.mjs';
import { encode } from './webp.mjs';

const SITE = fileURLToPath(new URL('../', import.meta.url));
const check = process.argv.includes('--check');

const sha256 = (/** @type {Buffer} */ bytes) => createHash('sha256').update(bytes).digest('hex');

function run() {
  const work = mkdtempSync(path.join(tmpdir(), 'penmoss-site-shots-'));
  try {
    const png = process.env['PENMOSS_SHOTS_PNG'] ?? path.join(work, 'png');
    rmSync(png, { recursive: true, force: true });
    const result = spawnSync(
      'pnpm',
      ['exec', 'playwright', 'test', '--config', 'scripts/screenshots.config.ts'],
      { cwd: SITE, stdio: 'inherit', env: { ...process.env, PENMOSS_SHOTS_DIR: png } },
    );
    if (result.status !== 0) throw new Error('The screenshot run failed (see above).');
    return { work, png };
  } catch (error) {
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
}

const { work, png } = run();
try {
  const images = await encode(png, MAC);
  const target = check ? path.join(work, 'img') : IMG_DIR;
  mkdirSync(target, { recursive: true });
  let differ = 0;
  for (const [name, { bytes, quality }] of images) {
    writeFileSync(path.join(target, name), bytes);
    let mark = '';
    if (check) {
      let committed = null;
      try {
        committed = readFileSync(path.join(IMG_DIR, name));
      } catch {
        // Missing: it differs.
      }
      const same = committed !== null && committed.equals(bytes);
      if (!same) differ++;
      mark = same ? '  same' : '  DIFFERS';
    }
    console.log(
      `${name.padEnd(20)} ${String(bytes.length).padStart(7)} bytes  q${quality}  ${sha256(bytes).slice(0, 16)}${mark}`,
    );
  }
  const problems = imageProblems(target, [MAC]);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exitCode = 1;
  if (check) {
    const extra = readdirSync(target).filter((file) => !NAMES.includes(file));
    if (extra.length > 0) console.error(`Unexpected files: ${extra.join(', ')}`);
    if (differ > 0) {
      console.error(`${differ} image(s) differ from site/public/img: the run is not reproducible.`);
      process.exitCode = 1;
    } else {
      console.log('Every image matches site/public/img byte for byte.');
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
