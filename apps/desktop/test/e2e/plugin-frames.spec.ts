import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  dataDir,
  gitNotebook,
  go,
  holdForProof,
  launch,
  type Launched,
  mainBounds,
  notebookSection,
  removeDataDirs,
  turnOnPlugins,
} from './support';

// PEN-296 T3 in the Mac app: plugin frames from main's own runner (`penmoss-frame://runner`).
// New Page… makes a page that Pages shows in a page frame inside its viewer; a notebook plugin
// that tries every way out of its frame is refused each one, here where the app's own scheme,
// its IPC and the frame guard (will-frame-navigate) are real.

const opened: Launched[] = [];

test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
});
test.afterAll(() => removeDataDirs());

const HOSTILE_MANIFEST = JSON.stringify({
  id: 'com.example.hostile',
  name: 'Hostile',
  version: '1.0.0',
  api: 1,
  description: 'Tries every way out.',
  author: 'Penmoss Tests',
  kinds: [
    {
      id: 'card',
      name: 'Card',
      icon: 'file',
      storage: 'files',
      extension: 'card',
      viewer: 'viewer.html',
      new: { title: 'New Card…' },
    },
  ],
  permissions: [],
});

const HOSTILE = `<!doctype html><html><body><pre id="out"></pre><script type="module">
const out = {};
const tryIt = async (name, run) => {
  try { out[name] = 'ESCAPED: ' + String(await run()); } catch (e) { out[name] = 'blocked'; }
};
await tryIt('parentDom', () => window.parent.document.title);
await tryIt('localStorage', () => localStorage.length);
await tryIt('fetchApp', () => fetch('app://penmoss/index.html').then((r) => r.status));
await tryIt('fetchWeb', () => fetch('https://example.com/').then((r) => r.status));
await tryIt('desktopBridge', () => { if (!window.penmossDesktop) throw new Error('none'); return 'there'; });
await tryIt('parentBridge', () => typeof window.parent.penmossDesktop);
await tryIt('openWindow', () => { const w = window.open('https://example.com/'); if (!w) throw new Error('none'); return 'opened'; });
await tryIt('topNavigate', () => { window.top.location.href = 'https://example.com/'; return 'navigated'; });
await tryIt('frameWeb', () => new Promise((ok, no) => { const f = document.createElement('iframe'); f.src = 'https://example.com/'; f.onload = () => { try { ok(f.contentWindow.location.href); } catch (e) { no(e); } }; document.body.append(f); setTimeout(() => no(new Error('timeout')), 3000); }));
await tryIt('pageFrame', () => window.penmoss.call('frames.page'));
await tryIt('webRtc', () => { const c = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }); c.createDataChannel('x'); return 'made'; });
await tryIt('frameRealm', () => { const f = document.createElement('iframe'); document.body.append(f); const P = f.contentWindow.RTCPeerConnection; if (!P) throw new Error('none'); return 'reached'; });
document.getElementById('out').textContent = JSON.stringify(out);
document.body.dataset.ready = 'yes';
</script></body></html>`;

/** Puts a plugin folder in the notebook's repository, as another device would. */
function pushPlugin(remote: string, folder: string, files: Record<string, string>): void {
  const work = join(dataDir(), `clone-${folder}`);
  execFileSync('git', ['clone', '--quiet', remote, work]);
  for (const [path, text] of Object.entries(files)) {
    const file = join(work, '.penmoss/plugins', folder, path);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text);
  }
  execFileSync('git', ['-C', work, 'add', '-A']);
  execFileSync('git', [
    '-C',
    work,
    '-c',
    'user.name=Tests',
    '-c',
    'user.email=tests@example.com',
    'commit',
    '--quiet',
    '-m',
    'Add a plugin',
  ]);
  execFileSync('git', ['-C', work, 'push', '--quiet', 'origin', 'HEAD:main']);
}

/** The notebook's ⋯ menu in the sidebar. */
async function notebookMenu(page: Page, name: string) {
  const head = notebookSection(page, name).locator('.sb-section-head');
  await head.hover();
  await head.getByTestId('notebook-more').click();
}

async function runCommand(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox', { name: 'Command Palette' }).fill(name);
  await expect(palette.getByRole('option').first()).toContainText(name);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
}

test('a page shows in Pages’ frame, and a hostile plugin finds every way out shut', async () => {
  test.setTimeout(240_000);
  const launched = await launch();
  opened.push(launched);
  const { app, page, errors } = launched;
  await mainBounds(app, { x: 0, y: 0, width: 1440, height: 900 });
  const { name, remote } = await gitNotebook(launched, 'Personal');
  await turnOnPlugins(page, ['app.penmoss.pages']);

  // New Page… asks a name and what it should be (left empty: a blank page); Pages' viewer shows
  // it in a page frame of its own (PEN-297 T6, A1874).
  await notebookMenu(page, name);
  await page.getByTestId('notebook-more-new-page').click();
  const dialog = page.getByRole('dialog', { name: 'New Page' });
  await expect(dialog.getByRole('textbox', { name: 'Describe It' })).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Seed Calendar');
  await holdForProof(page);
  await dialog.getByRole('button', { name: 'Create Page' }).click();
  const viewer = page.locator('[data-testid="plugin-frame"]');
  await expect(viewer).toHaveAttribute('src', /^penmoss-frame:\/\/runner\/frame\?g=/, {
    timeout: 30_000,
  });
  await expect(viewer).toHaveAttribute('sandbox', 'allow-scripts allow-forms');
  const pages = page.frameLocator('[data-testid="plugin-frame"]');
  const shown = pages.frameLocator('[data-testid="page-frame"] >> nth=-1');
  await expect(shown.getByRole('heading', { name: 'New Page' })).toBeVisible({ timeout: 30_000 });

  // The page alone: no views bar, no source (PEN-334).
  await expect(page.getByTestId('plugin-item-views')).toHaveCount(0);
  await expect(pages.locator('.source')).toHaveCount(0);
  await expect(pages.getByTestId('page-problems')).toHaveText('Sealed · No Problems');

  // Open In → Finder writes the page's files to a folder of its own, and opens it (Finder is
  // stood in for here); a file saved there goes into the page, which opens again.
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as { openedPaths?: string[] }).openedPaths = opened;
    shell.openPath = (path: string) => {
      opened.push(path);
      return Promise.resolve('');
    };
  });
  await page.getByTestId('plugin-item-menu').click();
  await page.getByTestId('page-open-in').click();
  const openIn = page.getByTestId('page-open-in-flyout');
  await expect(openIn.getByRole('menuitem').first()).toHaveText('Finder');
  await holdForProof(page);
  await openIn.getByRole('menuitem', { name: 'Finder' }).click();
  const openedPath = () =>
    app.evaluate(() => (globalThis as { openedPaths?: string[] }).openedPaths?.[0] ?? '');
  await expect.poll(openedPath).toMatch(/\/Pages\/Seed Calendar \(\w{6}\)$/);
  const folder = await openedPath();
  const indexHtml = join(folder, 'index.html');
  await expect.poll(() => existsSync(indexHtml)).toBe(true);
  writeFileSync(indexHtml, `${readFileSync(indexHtml, 'utf8')}<h2>Beans</h2>`);
  await expect(shown.getByRole('heading', { name: 'Beans' })).toBeVisible({ timeout: 15_000 });
  await holdForProof(page);

  // Launch Claude Code (PEN-333) offers this Mac's terminals, Terminal first; where there is no
  // terminal it knows (CI's Linux runners), it isn't offered.
  await page.getByTestId('plugin-item-menu').click();
  if (process.platform === 'darwin') {
    await page.getByTestId('page-launch-claude').click();
    await expect(
      page.getByTestId('page-launch-claude-flyout').getByRole('menuitem').first(),
    ).toHaveText('Terminal');
    await holdForProof(page);
    await page.keyboard.press('Escape');
  } else {
    await expect(page.getByTestId('page-open-in')).toBeVisible();
    await expect(page.getByTestId('page-launch-claude')).toHaveCount(0);
  }
  await page.keyboard.press('Escape');

  // Nothing went wrong showing it (the hostile frame's refusals, below, are logged by design).
  expect(errors).toEqual([]);

  // A notebook plugin from another device, turned on here, then its item.
  pushPlugin(remote, 'hostile', {
    'penmoss-plugin.json': HOSTILE_MANIFEST,
    'viewer.html': HOSTILE,
  });
  await runCommand(page, 'Sync This Git Notebook Now');
  await go(page, '/settings/plugins');
  const row = page.getByTestId('plugin-row-com.example.hostile');
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.getByTestId('plugin-switch').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Turn On' }).click();
  await go(page, '/');
  await notebookMenu(page, name);
  await page.getByRole('menuitem', { name: 'New Card…' }).click();
  // A kind without a guide for agents asks only its name.
  const card = page.getByRole('dialog', { name: 'New Card' });
  await expect(card.getByRole('textbox', { name: 'Describe It' })).toHaveCount(0);
  await card.getByRole('button', { name: 'Create Card' }).click();
  const hostile = page.frameLocator('[data-testid="plugin-frame"]');
  await expect(hostile.locator('body')).toHaveAttribute('data-ready', 'yes', { timeout: 30_000 });
  const out = JSON.parse((await hostile.locator('#out').textContent()) ?? '{}') as Record<
    string,
    string
  >;
  expect(Object.keys(out)).toHaveLength(12);
  for (const [check, result] of Object.entries(out)) {
    expect(`${check}: ${result}`).toBe(`${check}: blocked`);
  }
  // WebRTC is refused past a proxy in every page of the app, plugins' frames among them.
  const policy = await app.evaluate(({ webContents }) =>
    webContents.getAllWebContents().map((each) => each.getWebRTCIPHandlingPolicy()),
  );
  expect(new Set(policy)).toEqual(new Set(['disable_non_proxied_udp']));
  // The window is where it was, and nothing went wrong in the app's own page.
  expect(page.url()).toMatch(/^app:\/\/penmoss\/notes\//);
  await holdForProof(page);
});
