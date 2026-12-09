import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  dataDir,
  gitNotebook,
  go,
  holdForProof,
  launch,
  mainBounds,
  notebookSection,
  removeDataDirs,
  type Launched,
} from './support';

// PEN-296 T3 in the Mac app: plug-in frames from main's own runner (`penmoss-frame://runner`).
// New Page… makes a page that Pages shows in a page frame inside its viewer; a notebook plug-in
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
document.getElementById('out').textContent = JSON.stringify(out);
document.body.dataset.ready = 'yes';
</script></body></html>`;

/** Puts a plug-in folder in the notebook's repository, as another device would. */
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
    'Add a plug-in',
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

test('a page shows in Pages’ frame, and a hostile plug-in finds every way out shut', async () => {
  test.setTimeout(240_000);
  const launched = await launch();
  opened.push(launched);
  const { app, page, errors } = launched;
  await mainBounds(app, { x: 0, y: 0, width: 1440, height: 900 });
  const { name, remote } = await gitNotebook(launched, 'Personal');

  // New Page… makes a page from Blank; Pages' viewer shows it in a page frame of its own.
  await notebookMenu(page, name);
  await page.getByTestId('notebook-more-new-page').click();
  const viewer = page.locator('[data-testid="plugin-frame"]');
  await expect(viewer).toHaveAttribute('src', /^penmoss-frame:\/\/runner\/frame\?g=/, {
    timeout: 30_000,
  });
  await expect(viewer).toHaveAttribute('sandbox', 'allow-scripts');
  const shown = page.frameLocator('[data-testid="plugin-frame"]').frameLocator('iframe');
  await expect(shown.getByRole('heading', { name: 'New Page' })).toBeVisible({ timeout: 30_000 });
  await holdForProof(page);
  // Nothing went wrong showing it (the hostile frame's refusals, below, are logged by design).
  expect(errors).toEqual([]);

  // A notebook plug-in from another device, turned on here, then its item.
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
  const hostile = page.frameLocator('[data-testid="plugin-frame"]');
  await expect(hostile.locator('body')).toHaveAttribute('data-ready', 'yes', { timeout: 30_000 });
  const out = JSON.parse((await hostile.locator('#out').textContent()) ?? '{}') as Record<
    string,
    string
  >;
  expect(Object.keys(out)).toHaveLength(10);
  for (const [check, result] of Object.entries(out)) {
    expect(`${check}: ${result}`).toBe(`${check}: blocked`);
  }
  // The window is where it was, and nothing went wrong in the app's own page.
  expect(page.url()).toMatch(/^app:\/\/penmoss\/notes\//);
  await holdForProof(page);
});
