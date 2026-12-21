#!/usr/bin/env node
/**
 * Builds the Penmoss browser extension for Chrome/Chromium and Firefox (PEN-254, A1900).
 *
 * 1. Builds `apps/web` with `VITE_PENMOSS_HOST=extension` and relative base `./`, excluding
 *    shipped plugin runtimes (no 13 MB Excalidraw font bundle).
 * 2. Generates the 5 extension HTML entry pages (`panel.html`, `popup.html`, `options.html`,
 *    `newtab.html`, `note.html`) with `data-penmoss-page="<name>"` and relative asset links.
 * 3. Bundles `src/background.ts` with esbuild into `background.js`.
 * 4. Writes `dist/chrome/` and `dist/firefox/` with their MV3 manifests and Moss Pen icons,
 *    plus `dist/penmoss-extension-chrome.zip` and `dist/penmoss-extension-firefox.zip`.
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';
import { buildManifest, EXTENSION_PAGES } from '../src/manifest.ts';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const root = resolve(here, '../..');
const dist = join(here, 'dist');
const webOut = join(dist, 'web');
const pkg = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
const withE2e = process.argv.includes('--e2e');

/** Tokens that must never ship in store background bundles (PEN-407 / T5). */
const FORBIDDEN_STORE_TOKENS = [
  'penmoss:test:',
  'penmoss:relay:setAuth',
  'SimulatedNativeHost',
  'FakeBackgroundBackend',
  'MemoryRemote',
];

function assertNoTestHooksInBundle(bundlePath) {
  const source = readFileSync(bundlePath, 'utf8');
  const leaked = FORBIDDEN_STORE_TOKENS.filter((token) => source.includes(token));
  if (leaked.length > 0) {
    throw new Error(
      `Store extension bundle ${bundlePath} unexpectedly contains test-only symbols: ${leaked.join(', ')}`,
    );
  }
}

async function bundleBackground(outfile, includeTestHooks) {
  await esbuild({
    entryPoints: [join(here, 'src/background.ts')],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['chrome120', 'firefox128'],
    minify: true,
    define: {
      __PENMOSS_TEST_HOOKS__: includeTestHooks ? 'true' : 'false',
    },
  });
}

function run(cmd, args, cwd, env = {}) {
  const done = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
  if (done.status !== 0) process.exit(done.status ?? 1);
}

/** Rewrites Vite's built `index.html` into an extension page with `data-penmoss-page`. */
function pageHtml(indexHtml, pageName) {
  let html = indexHtml
    .replace('<html lang="en">', `<html lang="en" data-penmoss-page="${pageName}">`)
    .replace(/\s*<link rel="manifest"[^>]*>\n?/g, '');
  if (pageName === 'newtab') {
    html = html
      .replace(
        '<script src="/theme-boot.js"></script>',
        '<script src="/newtab-boot.js"></script>\n    <script src="/theme-boot.js"></script>',
      )
      .replace(
        '<style>',
        '<style>html[data-penmoss-page="newtab"]:not([data-newtab-ready]){visibility:hidden}',
      );
  }
  return html;
}

function copyIcons(targetDir) {
  const iconsDir = join(targetDir, 'icons');
  mkdirSync(iconsDir, { recursive: true });
  const sourceIcon = join(root, 'apps/web/public/icons/icon-192.png');
  for (const size of ['16', '32', '48', '128']) {
    cpSync(sourceIcon, join(iconsDir, `icon-${size}.png`));
  }
}

function zipDir(sourceDir, zipPath) {
  rmSync(zipPath, { force: true });
  run('zip', ['-q', '-r', zipPath, '.'], sourceDir);
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// 1. Build the shared web bundle for the extension host (no shippedPlugins / Excalidraw fonts).
run(
  'pnpm',
  [
    'exec',
    'vite',
    'build',
    '--base',
    '/',
    '--outDir',
    webOut,
    '--emptyOutDir',
    '--logLevel',
    'warn',
  ],
  join(root, 'apps/web'),
  { VITE_PENMOSS_HOST: 'extension' },
);

if (existsSync(join(webOut, 'plugins'))) {
  throw new Error('Extension build unexpectedly contains shipped plugins directory.');
}

const builtIndex = readFileSync(join(webOut, 'index.html'), 'utf8');
// Remove PWA-only files that do not belong in an extension package.
for (const unused of ['index.html', 'manifest.webmanifest', 'apple-touch-icon.png']) {
  rmSync(join(webOut, unused), { force: true });
}
rmSync(join(webOut, 'icons'), { recursive: true, force: true });

// 2. Generate the 5 extension HTML entry pages.
for (const page of EXTENSION_PAGES) {
  writeFileSync(join(webOut, `${page}.html`), pageHtml(builtIndex, page));
}

// 3. Bundle the MV3 store background script (test hooks stripped) and synchronous new-tab boot script.
const storeBackground = join(webOut, 'background.js');
await bundleBackground(storeBackground, false);
assertNoTestHooksInBundle(storeBackground);
await esbuild({
  entryPoints: [join(here, 'src/newtab-boot.ts')],
  outfile: join(webOut, 'newtab-boot.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome120', 'firefox128'],
  minify: true,
});

// 4. Assemble clean Chrome/Chromium and Firefox store targets + zip artifacts.
for (const target of ['chrome', 'firefox']) {
  const out = join(dist, target);
  cpSync(webOut, out, { recursive: true });
  copyIcons(out);
  const manifest = buildManifest(target, { version: pkg.version });
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  assertNoTestHooksInBundle(join(out, 'background.js'));
  const zipPath = join(dist, `penmoss-extension-${target}.zip`);
  zipDir(out, zipPath);
  const kb = Math.round(statSync(zipPath).size / 1024);
  console.log(`Built ${target}: ${zipPath} (${kb} KB)`);
}

// 5. Optional Playwright e2e target (`dist/e2e/chrome`) with test hooks enabled.
if (withE2e) {
  const e2eOut = join(dist, 'e2e', 'chrome');
  cpSync(webOut, e2eOut, { recursive: true });
  await bundleBackground(join(e2eOut, 'background.js'), true);
  copyIcons(e2eOut);
  const manifest = buildManifest('chrome', { version: pkg.version });
  writeFileSync(join(e2eOut, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Built e2e chrome: ${e2eOut}`);
}

rmSync(webOut, { recursive: true, force: true });
