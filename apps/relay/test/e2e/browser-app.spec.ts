import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { relayE2eGitHubPort } from '../../../../scripts/checkout-ports.mjs';
import { ALL_TAGS, BOOKS, TITLES } from './seed';

/**
 * The browser app end to end (PEN-20): the relay serves the Mac app's own screens at `/app`, and
 * a browser signs in, opens the notebook another device pushed, and uses it, at a phone's size
 * and a laptop's (the `phone` and `laptop` projects). Each screen passes the UI audit
 * (scripts/ui-audit.cjs): Title Case, nothing sticking out, no sideways scrolling,
 * equal answers, and no list squeezed to a sliver (A1717). Nothing here is the browser's own:
 * every screen and flow is the Mac app's, as a browser gets it from a relay.
 */
const { audit } = createRequire(import.meta.url)('../../../../scripts/ui-audit.cjs') as {
  audit: (
    page: Page,
  ) => Promise<{ findings: Array<{ kind: string; where: string; detail: string }> }>;
};

/**
 * Signs in and opens the app, as the owner does in a new browser: GitHub's sign-in (faked, so
 * it comes straight back), Is This Your Computer?, and, the first time, Welcome to Penmoss's
 * steps to open the notebook in the repository and the usage question.
 */
async function openApp(
  page: Page,
  computer: 'My Computer' | 'Shared Computer' = 'My Computer',
): Promise<void> {
  // The usage question's dialog over the app (ExistingInstallConsent) opens once the analytics
  // status says to ask, which can come after the app is on screen: then over a later page, in
  // front of what the test clicks. Answered whenever it shows.
  const consent = page.getByTestId('consent-dialog');
  await page.addLocatorHandler(consent, async () => {
    await consent.getByRole('button', { name: 'Don’t Share' }).click();
    await expect(consent).toHaveCount(0);
  });
  await page.goto('/app/');
  await page.getByRole('button', { name: computer }).click();
  const welcome = page.getByRole('button', { name: 'Get Started' });
  // The app: its sidebar's Search on a laptop, its bar's on a phone.
  const app = page.getByRole('button', { name: /^Search( Notes)?$/ }).first();
  await expect(welcome.or(app)).toBeVisible({ timeout: 30_000 });
  if (await welcome.isVisible()) {
    await welcome.click();
    await page.getByText('Open an Existing Notebook').click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByTestId('first-run-repo-pick').click();
    await page.getByRole('button', { name: 'Open Personal' }).click();
  }
  // The usage question: the first run's Last Step, answered here, or the dialog over the app,
  // answered by the handler above. Only the Last Step's own button: an unscoped Don't Share also
  // found the modal dialog's, raced the handler for it, and when the handler won waited out the
  // test's timeout for a button already gone (CI, PR 423).
  const share = page.getByTestId('first-run-consent').getByRole('button', { name: 'Don’t Share' });
  await expect(share.or(app).first()).toBeVisible({ timeout: 60_000 });
  if (await share.isVisible()) await share.click();
  await expect(app).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** A screen of the app, once it has settled. */
async function visit(page: Page, path: string): Promise<void> {
  await page.goto(`/app${path}`);
  await expect(page.locator('#root')).not.toBeEmpty();
  await page.waitForLoadState('networkidle');
}

/** The id of a note in the notebook, by its title, from the app's own search. */
async function noteId(page: Page, title: string): Promise<string> {
  await visit(page, '/');
  await page
    .getByRole('button', { name: /^Search( Notes)?$/ })
    .first()
    .click();
  await page.keyboard.type(title);
  await page
    .getByRole('option', { name: new RegExp(title) })
    .first()
    .click();
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true', {
    timeout: 40_000,
  });
  const id = /\/notes\/([0-9A-Z]{26})/.exec(page.url())?.[1];
  expect(id).toBeTruthy();
  return id!;
}

test('every screen passes the UI audit, the Tags page showing its tags', async ({ page }) => {
  await openApp(page);
  const ids = {
    long: await noteId(page, TITLES.long),
    tasks: await noteId(page, TITLES.tasks),
    empty: await noteId(page, TITLES.empty),
  };
  const screens = [
    '/',
    `/notes/${ids.long}`,
    `/notes/${ids.tasks}`,
    `/notes/${ids.empty}`,
    '/tags',
    '/trash',
    '/graph',
    '/settings',
  ];
  await visit(page, '/settings');
  const sections = await page
    .getByRole('navigation', { name: 'Settings Sections' })
    .getByRole('link')
    .evaluateAll((links) =>
      links
        .map((link) => (link.getAttribute('href') ?? '').replace(/^\/app/, ''))
        .filter((href) => href.startsWith('/settings/')),
    );
  // The browser's own section is there, with the Mac's.
  expect(sections).toContain('/settings/this-browser');
  const found: string[] = [];
  for (const path of [...screens, ...sections]) {
    await visit(page, path);
    if (path.startsWith('/notes/')) {
      await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true', {
        timeout: 40_000,
      });
    }
    const { findings } = await audit(page);
    found.push(...findings.map((each) => `${path} · ${each.kind}: ${each.where} ${each.detail}`));
  }
  expect(found).toEqual([]);

  // The Tags page lists every tag, its list as tall as the window lets it be (A1717).
  await visit(page, '/tags');
  await expect(page.getByTestId('tags-count')).toContainText(`${ALL_TAGS} Tags`);
  const list = await page.getByTestId('tags-page-scroll').boundingBox();
  expect(list!.height).toBeGreaterThan(300);
  await expect(page.getByText('#topic0', { exact: true })).toBeVisible();
});

test('with no note open, a phone and a laptop show what the Mac shows: a dad joke', async ({
  page,
}) => {
  await openApp(page);
  await visit(page, '/');
  // The Mac app's empty state at every width (A1719), not a page of its own on a phone.
  await expect(page.getByTestId('empty-joke')).toBeVisible();
  await expect(page.getByTestId('empty-joke')).not.toHaveText('');
  await expect(page.getByTestId('empty-hint').first()).toBeVisible();
  await expect(page.getByTestId('phone-home')).toHaveCount(0);
});

test('a reload shows the notes kept in this browser, in their theme, before the sync ends', async ({
  page,
}) => {
  await openApp(page);
  await visit(page, '/settings/appearance');
  // The card around the theme's radio, as a person clicks it.
  await page
    .getByRole('radio', { name: /^Nord\b/ })
    .locator('xpath=..')
    .click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'nord');
  // GitHub slow from now on, as on a phone's network: the first sync takes many seconds.
  const github = `http://127.0.0.1:${relayE2eGitHubPort()}`;
  await fetch(`${github}/__e2e/slow?ms=5000`, { method: 'POST' });
  try {
    await page.goto('/app/tags');
    // As the Mac shows its own copy at once (A1720): the tags, while the sync still runs.
    await expect(page.getByTestId('tags-count')).toContainText(`${ALL_TAGS} Tags`, {
      timeout: 3000,
    });
    // The theme chosen stays from the first paint; it never falls back to the default.
    const themes = await page.evaluate(async () => {
      const seen = new Set<string>();
      for (let i = 0; i < 30; i++) {
        seen.add(document.documentElement.dataset['theme'] ?? '');
        await new Promise((done) => setTimeout(done, 100));
      }
      return [...seen];
    });
    expect(themes).toEqual(['nord']);
  } finally {
    await fetch(`${github}/__e2e/slow?ms=0`, { method: 'POST' });
  }
});

test('on a shared computer, a reload keeps the theme, and nothing outlives the tab', async ({
  page,
  context,
}) => {
  await openApp(page, 'Shared Computer');
  await visit(page, '/settings/appearance');
  await page
    .getByRole('radio', { name: /^Nord\b/ })
    .locator('xpath=..')
    .click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'nord');
  // Each reload syncs the notebook again here (A1712): the theme chosen stays all the while.
  await page.reload();
  const themes = await page.evaluate(async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) {
      seen.add(document.documentElement.dataset['theme'] ?? '');
      await new Promise((done) => setTimeout(done, 100));
    }
    return [...seen];
  });
  expect(themes).toEqual(['nord']);
  // The browser's own storage, as another page of the relay sees it, holds none of the app's
  // settings (A1720): they were in the tab's storage only.
  const other = await context.newPage();
  await other.goto('/notebooks');
  const kept = await other.evaluate(() => Object.keys(window.localStorage));
  expect(kept.filter((key) => key.startsWith('penmoss.'))).toEqual([]);
});

test('opening a note leaves its edit time as it was', async ({ page }, info) => {
  await openApp(page);
  const id = await noteId(page, TITLES.long);
  await visit(page, `/notes/${id}`);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true', {
    timeout: 40_000,
  });
  // A sync after opening, as a browser's first look does.
  await page.waitForTimeout(5000);
  if (info.project.name === 'phone') {
    await page.getByTestId('note-actions').filter({ visible: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'View Metadata' }).click();
  }
  // Pushed by the other device on 29 October; nothing here has changed it.
  await expect(page.getByTestId('info-edited')).toHaveText(/^Oct 29\b/);
});

test("a phone's formatting bar has Android's buttons, and + opens the blocks", async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'phone', 'The formatting bar is the phone layout’s');
  await openApp(page);
  const id = await noteId(page, TITLES.tasks);
  await visit(page, `/notes/${id}`);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true', {
    timeout: 40_000,
  });
  await page
    .locator('[data-testid="note-body"] .ProseMirror')
    .getByText('A task', { exact: true })
    .click();
  const bar = page.getByRole('toolbar', { name: 'Formatting' });
  // Android's bar, in its order (A301, A482, A483, A747, A1950); the table's only in a table.
  const names = await bar
    .locator(':scope > button, :scope > .menu-anchor > button')
    .evaluateAll((buttons) => buttons.map((each) => each.getAttribute('aria-label')));
  expect(names).toEqual([
    'Insert a Block',
    'Bold',
    'Italic',
    'Inline Code',
    'Link',
    'Hidden Comment',
    'Text Style',
    'Block Actions',
    'Bulleted List',
    'Numbered List',
    'Checklist',
    'Symbol',
    'Outdent',
    'Indent',
    'Add a Picture',
    'Attach a File',
    'Undo',
    'Redo',
  ]);
  await expect(bar.getByRole('button', { name: 'Checklist' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.screenshot({ path: info.outputPath('bar.png') });

  // + opens the slash menu's blocks at the caret, as a right-click does on the Mac.
  await bar.getByRole('button', { name: 'Insert a Block' }).click();
  const blocks = page.getByTestId('slash-menu');
  await expect(blocks).toBeVisible();
  await expect(blocks.getByRole('option', { name: /Heading 1/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('insert.png') });
  // A checklist's item can become a numbered list's, as `/` there does.
  await blocks.getByRole('option', { name: 'Numbered List', exact: true }).click();
  await expect(page.locator('[data-testid="note-body"] .ProseMirror ol')).toHaveCount(1);
  await expect(bar.getByRole('button', { name: 'Numbered List' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await bar.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('[data-testid="note-body"] .ProseMirror ol')).toHaveCount(0);

  // Indent and Outdent: the second task goes under the first, and back.
  await page
    .locator('[data-testid="note-body"] .ProseMirror')
    .getByText('Done', { exact: true })
    .click();
  await bar.getByRole('button', { name: 'Indent' }).click();
  await expect(page.locator('[data-testid="note-body"] .ProseMirror li li')).toHaveCount(1);
  await bar.getByRole('button', { name: 'Outdent' }).click();
  await expect(page.locator('[data-testid="note-body"] .ProseMirror li li')).toHaveCount(0);

  // Text Style and Block Actions are the app's menus, as sheets.
  await bar.getByRole('button', { name: 'Text Style' }).click();
  const styles = page.getByRole('menu', { name: 'Text Style' });
  await expect(styles.getByRole('menuitem', { name: 'Heading 6' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('style.png') });
  await page.keyboard.press('Escape');
  await bar.getByRole('button', { name: 'Block Actions' }).click();
  const actions = page.getByRole('menu', { name: 'Block Actions' });
  await expect(actions.getByRole('menuitem', { name: 'Delete Block' })).toBeVisible();
  await actions.getByRole('menuitem', { name: 'Turn Into…' }).click();
  await expect(actions.getByRole('menuitem', { name: /Heading 1/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('turn-into.png') });
  await page.keyboard.press('Escape');
  await expect(actions).toHaveCount(0);
});

/** A plain green PNG, made here. */
async function greenPngOf(width: number, height: number): Promise<Buffer> {
  const { deflateSync, crc32 } = await import('node:zlib');
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array(width).fill([0x5b, 0x8c, 0x5a]).flat()),
  ]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A web page on this computer for the clip test, with a picture. */
async function fixtureSite(): Promise<{ readonly origin: string; readonly close: () => void }> {
  const { createServer } = await import('node:http');
  const article = `<!doctype html><html><head><title>Raised Beds</title></head><body><article>
    <h1>Raised Beds</h1>
    <p>Raised beds warm up early in spring and drain well after rain, so seedlings can go in weeks
    sooner than in open ground. They also keep paths tidy and save your back at weeding time.</p>
    <h2>Building</h2>
    <p>Use untreated timber, four boards high, and screw the corners to posts driven well into the
    soil. Line the base with cardboard to smother the weeds, then fill with compost and topsoil.</p>
    <p><img src="/bed.png" alt="A finished bed" width="400" height="300"></p>
    <h2>Planting</h2>
    <p>Plant closer than you would in rows: a square foot each for lettuce, four to a square for
    onions, and one courgette to a whole bed. Water at the roots in the morning.</p>
  </article></body></html>`;
  const picture = await greenPngOf(400, 300);
  const server = createServer((request, response) => {
    if (request.url === '/beds') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(article);
    } else if (request.url === '/bed.png') {
      response.writeHead(200, { 'content-type': 'image/png' }).end(picture);
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address() as { port: number };
  return { origin: `http://127.0.0.1:${address.port}`, close: () => server.close() };
}

// PEN-213 T4 (A1765): in the browser app, Quick Capture clips a link's page through the relay,
// which fetches it and its picture; without Browser Rendering there is no Save Screenshot.
test('Quick Capture saves a link’s page as a new note in Inbox, fetched by the relay', async ({
  page,
}, info) => {
  test.skip(info.project.name === 'phone', 'One size is enough: the form is the Mac app’s own.');
  const site = await fixtureSite();
  try {
    await openApp(page);
    await visit(page, '/');
    await page.keyboard.press('ControlOrMeta+Shift+KeyK');
    const dialog = page.getByTestId('capture-dialog');
    await dialog.getByTestId('capture-text').fill(`${site.origin}/beds\nFor the allotment`);
    await expect(dialog.getByTestId('capture-page-text')).toBeChecked();
    await expect(dialog.getByTestId('capture-screenshot')).toHaveCount(0);
    await expect(dialog.getByRole('radio', { name: 'New Note in Inbox' })).toBeChecked();
    await expect(dialog.getByTestId('capture-clip-hint')).toHaveText(
      'Pages always go in a new note in Inbox.',
    );
    await page.screenshot({ path: info.outputPath('capture.png') });
    await dialog.getByTestId('capture-save').click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });

    await noteId(page, 'Raised Beds');
    const note = page.getByTestId('note-view');
    await expect(note.getByRole('heading', { name: 'Building' })).toBeVisible();
    await expect(note.getByText('For the allotment')).toBeVisible();
    await expect(note.getByRole('img', { name: 'A finished bed' })).toBeVisible({
      timeout: 20_000,
    });
    await page.screenshot({ path: info.outputPath('note.png') });
  } finally {
    site.close();
  }
});

test('New Base asks for its notes, properties, layout and name, and fits a phone (PEN-274)', async ({
  page,
}, info) => {
  await openApp(page);
  await visit(page, '/');
  if (info.project.name === 'phone') {
    await page.getByRole('button', { name: 'Open Navigation' }).click();
  }
  const head = page.locator('.sb-source > .sb-section-head').first();
  await head.hover();
  await head.getByTestId('notebook-more').click();
  await page.getByTestId('notebook-more-new-base').click();
  const dialog = page.getByTestId('new-base-dialog').getByRole('dialog');
  await expect(dialog).toBeVisible();
  const box = (await dialog.boundingBox())!;
  const viewport = page.viewportSize()!;
  // On a phone the dialog is the screen, as every overlay there is.
  if (info.project.name === 'phone') expect(box.height).toBeGreaterThan(viewport.height * 0.9);

  // Notes: the books in Reading, from the tree.
  await page.getByTestId('new-base-scope-folder').check();
  await page.locator('[data-testid="new-base-folder-option"][data-path="Reading"]').click();
  await expect(page.getByTestId('new-base-matches')).toContainText(`${BOOKS.length} notes match`);
  await page.screenshot({ path: info.outputPath('notes.png') });

  await page.getByTestId('new-base-next').click();
  await expect(page.getByTestId('new-base-property')).toHaveText([
    /author.*Text/,
    /rating.*Number/,
    /status.*Select/,
  ]);
  await page.getByTestId('new-base-next').click();
  await page.getByTestId('new-base-layout-kanban').click();
  await expect(page.getByTestId('new-base-lanes')).toHaveValue('status');
  await page.getByTestId('new-base-next').click();
  await page.keyboard.type('Books');
  await page.screenshot({ path: info.outputPath('name.png') });
  // Skip, Back and Make Base all fit across the footer, at either size.
  for (const id of ['new-base-blank', 'new-base-back', 'new-base-make']) {
    const button = (await page.getByTestId(id).boundingBox())!;
    expect(button.x + button.width).toBeLessThanOrEqual(box.x + box.width);
  }
  expect((await dialog.boundingBox())!.height).toBe(box.height);
  // The footer isn't a set of equal answers: Skip is the quiet way out and Make Base leads, as the
  // reviewed design has them (docs/ux-conventions.md: unless the design says why one leads).
  const { findings } = await audit(page);
  expect(findings.filter((each) => !each.where.includes('button#new-base-blank'))).toEqual([]);
  await page.getByTestId('new-base-make').click();

  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('base-page')).toHaveAttribute('aria-label', 'Books');
  await expect(page.getByTestId('base-lane').first()).toContainText('To Read');
  for (const book of BOOKS) await expect(page.getByText(book.title).first()).toBeVisible();
  // The header (PEN-278): the view's stats, Options and New Note, fitting either size.
  await expect(page.getByTestId('base-count')).toHaveText(
    new RegExp(`^${BOOKS.length} Notes · 1 Filter · Grouped by status · Updated `),
  );
  await expect(page.getByTestId('base-options')).toBeVisible();
  await expect(page.getByTestId('base-new-note')).toBeVisible();
  expect((await audit(page)).findings).toEqual([]);
  await page.screenshot({ path: info.outputPath('board.png') });
});

test('built relay stylesheet and Add Notebook flow are served from app-dist', async ({ page }) => {
  await openApp(page);
  const css = await page.request.get('/relay/app.css');
  expect(css.status()).toBe(200);
  expect(css.headers()['content-type']).toContain('text/css');
  expect(await css.text()).toContain('.fr-screen');

  const flow = await page.request.get('/notebooks/add/flow.js');
  expect(flow.status()).toBe(200);
  expect(flow.headers()['content-type']).toContain('text/javascript');
  expect(await flow.text()).toContain('relay-add-root');
});
