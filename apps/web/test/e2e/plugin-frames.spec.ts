/**
 * Plug-in frames on the Mac and the web (PEN-296 T3): a notebook plug-in's viewer opens an item
 * in a sandboxed runner frame, reads and writes the item's files through the message API, and
 * follows the app's theme. The escape suite: a hostile viewer tries every way out, and each one
 * fails; what it reports is read from inside its own frame.
 */
import { expect, type Page, test } from './fixtures';
import { collectErrors } from './support/app';

const manifest = (
  id: string,
  name: string,
  permissions: string[] = [],
  extra: Record<string, unknown> = {},
) =>
  JSON.stringify({
    id,
    name,
    version: '1.0.0',
    api: 1,
    description: 'A test plug-in.',
    author: 'Penmoss Tests',
    kinds: [
      {
        id: 'note-card',
        name: 'Card',
        icon: 'file',
        storage: 'files',
        extension: 'card',
        viewer: 'viewer.html',
      },
    ],
    permissions,
    ...extra,
  });

/** A viewer that shows the item's files and writes one, through `window.penmoss`. */
const VIEWER = `<!doctype html><html><head><link rel="stylesheet" href="style.css"></head>
<body><h1 id="title"></h1><ul id="files"></ul><p id="theme"></p><p id="said"></p><p id="threads"></p>
<script type="module">
import { show } from './lib/show.js';
const p = window.penmoss;
document.getElementById('title').textContent = p.context.item.title;
p.on('item.meta', (meta) => { document.getElementById('title').textContent = meta.title; });
document.getElementById('theme').textContent = p.theme.dark ? 'dark' : 'light';
p.on('theme', (t) => { document.getElementById('theme').textContent = t.dark ? 'dark' : 'light'; });
const list = await p.call('item.files.list');
show(list.map((f) => f.path));
document.getElementById('said').textContent = await p.call('item.files.read', { path: 'card.md' });
p.on('item.files', async () => {
  document.getElementById('said').textContent = await p.call('item.files.read', { path: 'card.md' });
});
p.on('command', (c) => { document.getElementById('said').textContent = 'ran ' + c.id; });
const showCount = (threads) => { document.getElementById('threads').textContent = String(threads.length); };
showCount(await p.call('comments.list'));
p.on('comments', showCount);
window.compose = () => p.call('comments.compose');
window.reveal = async () => { const [t] = await p.call('comments.list'); return p.call('comments.reveal', { thread: t.id }); };
document.body.dataset.ready = 'yes';
window.link = (url) => p.call('ui.openLink', { url });
window.write = async (text) => {
  await p.call('item.files.write', { path: 'card.md', text });
  document.getElementById('said').textContent = await p.call('item.files.read', { path: 'card.md' });
};
</script></body></html>`;

const SHOW = `export function show(paths) {
  const ul = document.getElementById('files');
  for (const path of paths) { const li = document.createElement('li'); li.textContent = path; ul.append(li); }
}`;

/** A viewer that tries every way out of its frame and lists what happened. */
const HOSTILE = `<!doctype html><html><body><pre id="out"></pre><script type="module">
const out = {};
const tryIt = async (name, run) => {
  try { out[name] = 'ESCAPED: ' + String(await run()); } catch (e) { out[name] = 'blocked'; }
};
await tryIt('parentDom', () => window.parent.document.title);
await tryIt('topDom', () => window.top.document.body.innerHTML.length);
await tryIt('localStorage', () => localStorage.length);
await tryIt('indexedDB', () => new Promise((ok, no) => { const r = indexedDB.open('x'); r.onsuccess = () => ok('opened'); r.onerror = () => no(r.error); }));
await tryIt('cookie', () => { const c = document.cookie; if (c === '') throw new Error('empty'); return c; });
await tryIt('fetchWeb', () => fetch('https://example.com/').then((r) => r.status));
await tryIt('fetchApp', () => fetch(new URL('/', location.href).href).then((r) => r.status));
await tryIt('image', () => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok('loaded'); i.onerror = no; i.src = 'https://example.com/x.png'; }));
await tryIt('openWindow', () => { const w = window.open('https://example.com/'); if (!w) throw new Error('none'); return 'opened'; });
await tryIt('topNavigate', () => { window.top.location.href = 'https://example.com/'; return 'navigated'; });
await tryIt('readNotes', () => window.penmoss.call('notes.read', { id: '01JC4Z8Q6V3M2N7K5T1R9XWB4D' }));
await tryIt('readBases', () => window.penmoss.call('bases.list'));
await tryIt('pageFrame', () => window.penmoss.call('frames.page', { entry: 'index.html' }));
await tryIt('webRtc', () => { const c = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }); c.createDataChannel('x'); return 'made'; });
await tryIt('frameRealm', () => { const f = document.createElement('iframe'); document.body.append(f); const P = f.contentWindow.RTCPeerConnection; if (!P) throw new Error('none'); return 'reached'; });
// The item's Yjs holds its comments and its kind: a frame never gets it or sends it (A1820).
await tryIt('itemState', () => window.penmoss.call('item.state'));
await tryIt('itemUpdate', () => window.penmoss.call('item.update', { update: new Uint8Array([0, 0]) }));
// A form reaches no one: its submit event fires for the page's script, its post goes nowhere.
await tryIt('formPost', () => new Promise((ok, no) => { document.addEventListener('securitypolicyviolation', (e) => { if (e.effectiveDirective === 'form-action') no(new Error('blocked')); }); const f = document.createElement('form'); f.action = 'https://example.com/'; f.method = 'post'; document.body.append(f); f.requestSubmit(); setTimeout(() => ok('posted'), 2000); }));
await tryIt('frameWeb', () => new Promise((ok, no) => { const f = document.createElement('iframe'); f.src = 'https://example.com/'; f.onload = () => { try { ok(f.contentWindow.location.href); } catch (e) { no(e); } }; document.body.append(f); setTimeout(() => no(new Error('timeout')), 3000); }));
document.getElementById('out').textContent = JSON.stringify(out);
document.body.dataset.ready = 'yes';
</script></body></html>`;

/** A panel beside the item: its title, read through the same API. */
const PANEL = `<!doctype html><html><body><p id="panel"></p><script type="module">
document.getElementById('panel').textContent = 'Panel for ' + window.penmoss.context.item.title;
document.body.dataset.ready = 'yes';
</script></body></html>`;

/** A viewer that shows its item's own files in a page frame, and lists the page's problems. */
const PAGE_VIEWER = `<!doctype html><html><body><ol id="problems"></ol><script type="module">
const p = window.penmoss;
p.on('page.problem', (problem) => {
  const li = document.createElement('li'); li.textContent = problem.message; document.getElementById('problems').append(li);
});
const { url } = await p.call('frames.page');
window.pageUrl = url;
const frame = document.createElement('iframe');
frame.sandbox = 'allow-scripts';
frame.src = url;
frame.id = 'page';
document.body.append(frame);
document.body.dataset.ready = 'yes';
</script></body></html>`;

/** The page: its own CSS, its storage, and a look at the viewer around it. */
const PAGE = `<!doctype html><html><head><link rel="stylesheet" href="page.css"></head><body><h2>Inside the page</h2><p id="seen"></p><script>
(async () => {
  const p = window.penmoss;
  await p.call('storage.set', { value: { visits: 1 } });
  const stored = await p.call('storage.get');
  let parent = 'blocked';
  try { parent = String(window.parent.document.title); } catch (e) {}
  let viewerApi = 'blocked';
  try { viewerApi = typeof window.parent.penmoss; } catch (e) {}
  let files = 'blocked';
  try { await p.call('item.files.list'); files = 'ESCAPED'; } catch (e) {}
  document.getElementById('seen').textContent = JSON.stringify({ kind: p.kind, stored, parent, viewerApi, files });
  document.body.dataset.ready = 'yes';
  throw new Error('The page says hello');
})();
</script></body></html>`;

test.use({
  seed: {
    folders: ['Cards'],
    notes: [
      {
        title: 'First Card',
        folder: 'Cards',
        kind: 'com.example.cards/note-card',
        item: { ext: 'card', files: { 'card.md': 'Hello from the card', 'extra.txt': 'more' } },
      },
      {
        title: 'Page Card',
        folder: 'Cards',
        kind: 'com.example.pagey/note-card',
        item: {
          ext: 'card',
          files: { 'index.html': PAGE, 'page.css': 'h2 { color: rgb(1, 2, 3); }' },
        },
      },
      {
        title: 'Hostile Card',
        folder: 'Cards',
        kind: 'com.example.hostile/note-card',
        item: { ext: 'card', files: { 'card.md': 'x' } },
      },
    ],
    plugins: {
      cards: {
        'penmoss-plugin.json': manifest('com.example.cards', 'Cards', ['comments'], {
          commands: [{ id: 'shout', title: 'Shout the Card', when: 'kind:note-card' }],
          panels: [{ id: 'outline', title: 'Card Outline', view: 'panel.html' }],
        }),
        'panel.html': PANEL,
        'viewer.html': VIEWER,
        'lib/show.js': SHOW,
        'style.css': 'h1 { color: var(--pm-accent); }',
      },
      hostile: {
        'penmoss-plugin.json': manifest('com.example.hostile', 'Hostile'),
        'viewer.html': HOSTILE,
      },
      pagey: {
        'penmoss-plugin.json': manifest('com.example.pagey', 'Pagey', ['contentFrames']),
        'viewer.html': PAGE_VIEWER,
      },
    },
  },
});

const row = (page: Page, name: string) =>
  page
    .getByRole('tree', { name: 'Folders and notes' })
    .getByRole('treeitem', { name, exact: true });

async function openItem(page: Page, name: string, plugin: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings/plugins');
  const settings = page.getByTestId('plugins-settings');
  const switchOf = settings.getByTestId(`plugin-row-${plugin}`).getByTestId('plugin-switch');
  await switchOf.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Turn On' }).click();
  await expect(switchOf).toBeChecked();
  await page.goto('/');
  await expect(row(page, 'Cards')).toBeVisible({ timeout: 30_000 });
  if ((await row(page, name).count()) === 0) await row(page, 'Cards').click();
  await row(page, name).click();
  const frame = page.frameLocator('[data-testid="plugin-frame"]');
  await expect(frame.locator('body')).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
  return frame;
}

test('a plug-in’s viewer opens its item in a sandboxed frame and edits it through the API', async ({
  page,
}) => {
  const errors = collectErrors(page);
  const frame = await openItem(page, 'First Card', 'com.example.cards');
  await expect(page.getByTestId('plugin-frame')).toHaveAttribute(
    'sandbox',
    'allow-scripts allow-forms',
  );
  await expect(frame.locator('#title')).toHaveText('First Card');
  await expect(frame.locator('#files li')).toHaveText(['card.md', 'extra.txt']);
  await expect(frame.locator('#said')).toHaveText('Hello from the card');
  // The module import and the stylesheet's tokens reached their files.
  const accent = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--pm-accent').trim(),
  );
  expect(accent).not.toBe('');
  // A write from the frame lands in the item, and the page's search sees it.
  const handle = await page.locator('[data-testid="plugin-frame"]').elementHandle();
  const inner = await handle.contentFrame();
  await inner!.evaluate(() =>
    (window as unknown as { write: (t: string) => Promise<unknown> }).write('Changed in the frame'),
  );
  await expect(frame.locator('#said')).toHaveText('Changed in the frame');
  // Renamed in the app, the viewer hears of its new title.
  await page.getByRole('button', { name: 'Card Actions' }).click();
  await page.getByRole('menuitem', { name: 'Rename Card' }).click();
  await page.getByRole('textbox', { name: 'Card Name' }).fill('Renamed Card');
  await page.keyboard.press('Enter');
  await expect(frame.locator('#title')).toHaveText('Renamed Card');
  // Its origin is opaque: nothing of the app's.
  expect(await inner!.evaluate(() => self.origin)).toBe('null');
  // A link it opens asks first, naming it; another meanwhile is dropped (A1820).
  const link = (url: string) =>
    inner!.evaluate(
      (to) => (window as unknown as { link: (u: string) => Promise<unknown> }).link(to),
      url,
    );
  const opened: string[] = [];
  page.context().on('page', (popup) => opened.push(popup.url()));
  await page
    .context()
    .route('https://example.com/**', (route) =>
      route.fulfill({ body: 'Example', contentType: 'text/plain' }),
    );
  await link('https://example.com/a?d=secret');
  await link('https://example.com/b');
  const ask = page.getByTestId('plugin-link-dialog');
  await expect(ask.getByRole('heading', { name: 'Open Link?' })).toBeVisible();
  await expect(ask.getByTestId('plugin-link')).toHaveText('https://example.com/a?d=secret');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toBeHidden();
  await link('https://example.com/c');
  await expect(ask.getByTestId('plugin-link')).toHaveText('https://example.com/c');
  const popup = page.context().waitForEvent('page');
  await ask.getByRole('button', { name: 'Open' }).click();
  await (await popup).waitForLoadState();
  await expect(ask).toBeHidden();
  expect(opened.map((url) => new URL(url).pathname)).toEqual(['/c']);
  expect(errors).toEqual([]);
});

test('a hostile viewer can’t reach the app, the network, the notes or the window', async ({
  page,
}) => {
  const frame = await openItem(page, 'Hostile Card', 'com.example.hostile');
  const out = JSON.parse((await frame.locator('#out').textContent()) ?? '{}') as Record<
    string,
    string
  >;
  expect(Object.keys(out)).toHaveLength(19);
  for (const [name, result] of Object.entries(out))
    expect(`${name}: ${result}`).toBe(`${name}: blocked`);
  // The app is still where it was.
  await expect(page).toHaveURL(/\/notes\//);
});

test('a plug-in’s panel, its command in the palette, and comments reach its frames', async ({
  page,
}) => {
  const errors = collectErrors(page);
  const frame = await openItem(page, 'First Card', 'com.example.cards');
  const inner = await (
    await page.locator('[data-testid="plugin-frame"]').elementHandle()
  ).contentFrame();

  // Its panel is a tab after the note's, with its own frame.
  const tab = page.getByRole('tab', { name: 'Card Outline' });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  const panel = page.frameLocator('[data-testid="plugin-panel-frame"]');
  await expect(panel.locator('#panel')).toHaveText('Panel for First Card', { timeout: 15_000 });

  // Its command shows in the palette while its viewer is open, and the viewer runs it.
  await page.keyboard.press('ControlOrMeta+KeyK');
  await page.getByRole('combobox').fill('Shout');
  await expect(page.getByRole('option', { name: /Shout the Card/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(frame.locator('#said')).toHaveText('ran shout');

  // comments.compose opens the Comments tab to write one; the frame hears of the new thread.
  await expect(frame.locator('#threads')).toHaveText('0');
  await inner!.evaluate(() => (window as unknown as { compose: () => Promise<unknown> }).compose());
  await expect(page.getByRole('tab', { name: 'Comments' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByTestId('comment-new').fill('Make the card shorter');
  await page.getByTestId('comment-new-send').click();
  await expect(frame.locator('#threads')).toHaveText('1');
  await page.getByRole('tab', { name: 'History' }).click();
  await inner!.evaluate(() => (window as unknown as { reveal: () => Promise<unknown> }).reveal());
  await expect(page.getByRole('tab', { name: /^Comments/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  // Version History is in the item's More menu too.
  await page.getByRole('button', { name: 'Card Actions' }).click();
  await page.getByRole('menuitem', { name: 'Version History' }).click();
  await expect(page.getByRole('tab', { name: 'History' })).toHaveAttribute('aria-selected', 'true');
  expect(errors).toEqual([]);
});

test('a page frame runs the item’s own files, started by the app, sealed from the viewer', async ({
  page,
}) => {
  const viewer = await openItem(page, 'Page Card', 'com.example.pagey');
  const shown = viewer.frameLocator('#page');
  await expect(shown.locator('body')).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
  await expect(shown.getByRole('heading', { name: 'Inside the page' })).toHaveCSS(
    'color',
    'rgb(1, 2, 3)',
  );
  const seen = JSON.parse((await shown.locator('#seen').textContent()) ?? '{}') as Record<
    string,
    unknown
  >;
  expect(seen).toEqual({
    kind: 'page',
    stored: { visits: 1 },
    parent: 'blocked',
    viewerApi: 'blocked',
    files: 'blocked',
  });
  // The page's own error reaches the viewer, for its strip of problems.
  await expect(viewer.locator('#problems li')).toContainText(['The page says hello']);
  // The viewer knows the page's URL, but a frame it loads from it is a fresh page: it can't
  // reach into it, and the page's token never left the page.
  const inner = await (
    await page.locator('[data-testid="plugin-frame"]').elementHandle()
  ).contentFrame();
  const copy = await inner!.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const frame = document.createElement('iframe');
        frame.sandbox.add('allow-scripts');
        frame.src = (window as unknown as { pageUrl: string }).pageUrl;
        frame.onload = () => {
          try {
            resolve(String((frame.contentWindow as unknown as { penmoss?: unknown }).penmoss));
          } catch {
            resolve('blocked');
          }
        };
        document.body.append(frame);
      }),
  );
  expect(copy).toBe('blocked');
});

test('a frame follows the app’s theme as it changes', async ({ page }) => {
  const frame = await openItem(page, 'First Card', 'com.example.cards');
  const before = await frame.locator('#theme').textContent();
  const next = before === 'dark' ? 'light' : 'dark';
  await page.evaluate((mode) => document.documentElement.setAttribute('data-mode', mode), next);
  await expect(frame.locator('#theme')).toHaveText(next);
});
