import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  body,
  dataDir,
  gitNotebook,
  go,
  holdForProof,
  launch,
  mainBounds,
  notebookSection,
  removeDataDirs,
  ULID,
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
await tryIt('webRtc', () => { const c = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }); c.createDataChannel('x'); return 'made'; });
await tryIt('frameRealm', () => { const f = document.createElement('iframe'); document.body.append(f); const P = f.contentWindow.RTCPeerConnection; if (!P) throw new Error('none'); return 'reached'; });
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

  // Preview, Side by Side and Source in the bar; typing in the source changes the preview.
  const views = page.getByTestId('plugin-item-views');
  await expect(views.getByRole('radio')).toHaveCount(3);
  await expect(views.getByRole('radio', { name: 'Side by Side' })).toBeChecked();
  await pages.getByTestId('page-file-tab').filter({ hasText: 'index.html' }).click();
  await pages.locator('.cm-content').click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('<h2>Beans</h2>');
  await expect(shown.getByRole('heading', { name: 'Beans' })).toBeVisible({ timeout: 10_000 });
  await expect(pages.getByTestId('page-problems')).toHaveText('Sealed · No Problems');
  await holdForProof(page);
  await views.getByRole('radio', { name: 'Source' }).click();
  await expect(pages.locator('#pages')).toHaveAttribute('data-view', 'source');
  await views.getByRole('radio', { name: 'Preview' }).click();
  await expect(pages.locator('#pages')).toHaveAttribute('data-view', 'preview');

  // Its page.json asks to reach a site (PEN-297 T7): the Mac asks first; Don't Allow keeps it
  // sealed, Page Permissions… lets it through (its CSP names the site), and takes it away again.
  await views.getByRole('radio', { name: 'Side by Side' }).click();
  await pages.getByTestId('page-file-actions').click();
  await pages.getByTestId('page-new-file').click();
  const newFile = pages.getByTestId('page-new-file-dialog');
  await newFile.getByRole('textbox', { name: 'Name' }).fill('page.json');
  await newFile.getByRole('button', { name: 'Create File' }).click();
  await pages.locator('.cm-content').click();
  await page.keyboard.type('{"network": ["example.com"]');
  const ask = page.getByRole('dialog', { name: 'Allow Seed Calendar To…' });
  await expect(ask.getByTestId('page-access-asks')).toHaveText('Reach example.com', {
    timeout: 15_000,
  });
  await holdForProof(page);
  await ask.getByRole('button', { name: 'Don’t Allow' }).click();
  await expect(pages.getByTestId('page-problems')).toHaveText('Sealed · No Problems');
  const permissions = async (on: boolean) => {
    await page.getByTestId('plugin-item-menu').click();
    await page.getByRole('menuitem', { name: 'Page Permissions…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Page Permissions' });
    await dialog.getByTestId('page-permission').setChecked(on);
    await dialog.getByRole('button', { name: 'Save' }).click();
  };
  await permissions(true);
  await expect(pages.getByTestId('page-problems')).toHaveText('Reaches example.com · No Problems', {
    timeout: 15_000,
  });
  await permissions(false);
  await expect(pages.getByTestId('page-problems')).toHaveText('Sealed · No Problems', {
    timeout: 15_000,
  });
  await expect(ask).toHaveCount(0);

  // Comments on its parts (PEN-297 T8): an element picked on the preview, then lines in Source;
  // the Comments panel names each, and shows the element outlined when its place is chosen.
  await pages.getByTestId('page-comment-element').click();
  await expect(pages.getByTestId('page-picking')).toBeVisible();
  const beans = shown.getByRole('heading', { name: 'Beans' });
  await beans.hover();
  await expect(shown.locator('[data-penmoss="outline"]')).toHaveCount(1);
  await beans.click();
  const comments = page.getByTestId('comments-panel');
  await expect(comments.getByTestId('comment-item-draft')).toContainText('Element: “Beans”');
  await comments.getByTestId('comment-new').fill('Make it bigger.');
  await comments.getByTestId('comment-new-send').click();
  await expect(comments.getByTestId('comment-place')).toHaveText('Element: “Beans”');
  await comments.getByTestId('comment-place').click();
  await expect(shown.locator('[data-penmoss="outline"]')).toHaveCount(1);
  await holdForProof(page);
  await pages.getByTestId('page-file-tab').filter({ hasText: 'index.html' }).click();
  await pages.locator('.cm-line').first().click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await pages.getByTestId('page-comment-lines').click();
  await expect(comments.getByTestId('comment-item-draft')).toContainText('index.html, line 1');
  await comments.getByTestId('comment-new').fill('A subtitle?');
  await comments.getByTestId('comment-new-send').click();
  await expect(comments.getByTestId('comment-place')).toHaveCount(2);
  await expect(pages.getByTestId('page-comment-marker').first()).toBeVisible();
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
  // WebRTC is refused past a proxy in every page of the app, plug-ins' frames among them.
  const policy = await app.evaluate(({ webContents }) =>
    webContents.getAllWebContents().map((each) => each.getWebRTCIPHandlingPolicy()),
  );
  expect(new Set(policy)).toEqual(new Set(['disable_non_proxied_udp']));
  // The window is where it was, and nothing went wrong in the app's own page.
  expect(page.url()).toMatch(/^app:\/\/penmoss\/notes\//);
  await holdForProof(page);
});

/** A notebook plug-in's block (PEN-296 T10): a PNG drawn from its text, linked to its source. */
const STAMPS_MANIFEST = JSON.stringify({
  id: 'com.example.stamps',
  name: 'Stamps',
  version: '1.0.0',
  api: 1,
  description: 'A test plug-in with a block.',
  author: 'Penmoss Tests',
  blocks: [
    {
      id: 'stamp',
      name: 'Stamp',
      source: 'stamp',
      picture: 'png',
      editor: 'editor.html',
      insert: { title: 'Stamp', keywords: ['rubber'] },
    },
  ],
});

const STAMP_EDITOR = `<!doctype html><html><body><textarea id="text"></textarea><script type="module">
const p = window.penmoss;
const open = await p.call('block.open');
const field = document.getElementById('text');
field.value = open.source ? new TextDecoder().decode(open.source) : '';
p.on('block.finish', async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 200; canvas.height = 60;
  const g = canvas.getContext('2d');
  g.fillStyle = '#36c'; g.fillRect(0, 0, 200, 60);
  const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/png'));
  await p.call('block.done', {
    source: new TextEncoder().encode(field.value),
    picture: new Uint8Array(await blob.arrayBuffer()),
  });
});
document.body.dataset.ready = 'yes';
</script></body></html>`;

test('a plug-in’s block opens its editor in the runner’s frame, and Done and Cancel act', async () => {
  test.setTimeout(240_000);
  const launched = await launch({ macWindow: true });
  opened.push(launched);
  const { app, page, errors } = launched;
  await mainBounds(app, { x: 0, y: 0, width: 1280, height: 800 });
  const { remote } = await gitNotebook(launched, 'Personal');
  pushPlugin(remote, 'stamps', {
    'penmoss-plugin.json': STAMPS_MANIFEST,
    'editor.html': STAMP_EDITOR,
  });
  await runCommand(page, 'Sync This Git Notebook Now');
  await go(page, '/settings/plugins');
  const row = page.getByTestId('plugin-row-com.example.stamps');
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.getByTestId('plugin-switch').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Turn On' }).click();
  await go(page, '/');
  await runCommand(page, 'New Note');
  await expect(page).toHaveURL(ULID);
  await page.keyboard.type('Stamped');
  await page.keyboard.press('Enter');

  const editor = page.getByTestId('drawing-editor');
  const inner = page.frameLocator('[data-testid="drawing-editor-frame"]');
  const stamp = async (text: string) => {
    await expect(inner.locator('body')).toHaveAttribute('data-ready', 'yes', { timeout: 30_000 });
    await inner.locator('#text').fill(text);
  };
  // Cancel leaves the note as it was.
  await page.keyboard.type('/rubber');
  await page.keyboard.press('Enter');
  await expect(editor).toHaveAttribute('aria-label', 'New Stamp');
  await expect(page.locator('[data-testid="drawing-editor-frame"]')).toHaveAttribute(
    'src',
    /^penmoss-frame:\/\/runner\/frame\?g=/,
  );
  await stamp('Never');
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toBeHidden();
  await expect(body(page).getByTestId('drawing')).toHaveCount(0);
  // Done puts the picture in the note, linked to its source; Edit opens that source again.
  await page.keyboard.type('/stamp');
  await page.keyboard.press('Enter');
  await stamp('Approved');
  await editor.getByRole('button', { name: 'Done' }).click();
  await expect(editor).toBeHidden();
  const block = body(page).getByTestId('drawing');
  await expect(block).toHaveAttribute('data-state', 'ready');
  await block.hover();
  await block.getByRole('button', { name: 'Edit Stamp' }).click();
  await expect(inner.locator('#text')).toHaveValue('Approved', { timeout: 30_000 });
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toBeHidden();
  await holdForProof(page);
  expect(errors).toEqual([]);
});
