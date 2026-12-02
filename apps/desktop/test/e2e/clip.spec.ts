import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  capturePage,
  gitNotebook,
  holdForProof,
  launch,
  removeDataDirs,
  repositoryFile,
  repositoryFiles,
  type Launched,
} from './support';
import type {} from '../../../web/src/desktop/bridge';

// PEN-213: Quick Capture clips a web page. A capture holding a link shows Save Page Text and
// Save Screenshot; saved, the page's text, its pictures and a full-length screenshot go in a new
// note in Inbox with a `source` property, fetched by main through its own session. A page that
// can't be saved keeps the capture, with why, Save Link Only and Try Again. The pages come from
// a fixture site on this machine, which only a dev build told so (PENMOSS_TEST_CLIP_LOCAL) may
// reach.

const mac = process.platform === 'darwin';
const SAVE = mac ? 'Meta+Enter' : 'Control+Enter';
const FIXTURES = join(import.meta.dirname, '../../../../packages/editor/test/clip-fixtures');
/** A 2×2 PNG: every picture the fixture page shows. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==',
  'base64',
);

const opened: Launched[] = [];
let site: Server;
let origin = '';

test.beforeAll(async () => {
  site = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://x').pathname;
    if (path === '/veg/tomatoes') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(readFileSync(join(FIXTURES, 'article.html')));
    } else if (path === '/moved') {
      response.writeHead(302, { location: '/veg/tomatoes' });
      response.end();
    } else if (/\.(jpg|webp|png|gif)$/.test(path)) {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(PNG);
    } else {
      response.writeHead(404, { 'content-type': 'text/html' });
      response.end('<h1>Not here</h1>');
    }
  });
  await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});

test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
});
test.afterAll(async () => {
  removeDataDirs();
  await new Promise((resolve) => site.close(resolve));
});

async function start(): Promise<Launched> {
  const launched = await launch({ env: { PENMOSS_TEST_CLIP_LOCAL: '1' } });
  opened.push(launched);
  return launched;
}

interface MainHooks {
  penmossDesktop: {
    showCapture(): void;
    captureWindow(): { isVisible(): boolean } | null;
  };
}

const captureVisible = (app: ElectronApplication) =>
  app.evaluate(
    () => (globalThis as unknown as MainHooks).penmossDesktop.captureWindow()?.isVisible() ?? false,
  );

async function openCapture(app: ElectronApplication): Promise<Page> {
  await app.evaluate(() => (globalThis as unknown as MainHooks).penmossDesktop.showCapture());
  await expect.poll(() => captureVisible(app)).toBe(true);
  const page = await capturePage(app);
  await expect(page.getByTestId('capture-text')).toBeFocused();
  return page;
}

/** The capture window as it is, for the proof: the recording shows only the main window. */
async function still(page: Page, name: string): Promise<void> {
  await test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

async function fileNamed(remote: string, name: string): Promise<string> {
  const find = () => repositoryFiles(remote).find((path) => path.endsWith(name)) ?? null;
  await expect.poll(find, { timeout: 30_000 }).not.toBeNull();
  return find()!;
}

test('a captured link saves the page’s text, pictures and a screenshot in a new Inbox note', async () => {
  const launched = await start();
  const { app, page } = launched;
  const { remote } = await gitNotebook(launched);

  const capture = await openCapture(app);
  await capture.getByTestId('capture-text').fill(`${origin}/moved\nFor the greenhouse beds`);
  const boxes = capture.getByTestId('capture-clip');
  await expect(boxes.getByRole('checkbox', { name: 'Save Page Text' })).toBeChecked();
  await expect(boxes.getByRole('checkbox', { name: 'Save Screenshot' })).not.toBeChecked();
  await boxes.getByRole('checkbox', { name: 'Save Screenshot' }).check();
  // The destination rests: its fieldset is disabled, so are its choices.
  await expect(capture.getByRole('radio', { name: 'Today’s Note' })).toBeDisabled();
  await expect(capture.getByRole('radio', { name: 'New Note in Inbox' })).toBeChecked();
  await expect(capture.getByTestId('capture-clip-hint')).toHaveText(
    'Pages always go in a new note in Inbox.',
  );
  await holdForProof(capture);
  await still(capture, 'capture-window');
  await capture.keyboard.press(SAVE);
  // Saved, the window hides; a failure keeps it, saying why.
  const outcome = async () =>
    (await captureVisible(app))
      ? ((await capture
          .getByRole('alert')
          .textContent({ timeout: 200 })
          .catch(() => null)) ?? 'saving')
      : 'saved';
  await expect.poll(outcome, { timeout: 45_000 }).toBe('saved');

  // The note: in Inbox, titled by the page, the link first, its text, pictures and screenshot.
  const tree = page.getByRole('tree', { name: 'Folders and notes' });
  const inbox = tree.getByRole('treeitem', { name: 'Inbox', exact: true });
  await expect(inbox).toBeVisible();
  if ((await inbox.getAttribute('aria-expanded')) !== 'true') {
    await inbox.focus();
    await page.keyboard.press('ArrowRight');
  }
  await tree.getByRole('treeitem', { name: 'How to Grow Tomatoes', level: 2 }).click();
  const editor = page.locator('.ProseMirror').first();
  await expect(editor).toContainText('For the greenhouse beds');
  await expect(editor).toContainText('Ada Gardener · Garden Notes · 30 November 2026');
  await expect(editor.getByRole('heading', { name: 'Sowing' })).toBeVisible();
  await expect(editor.getByRole('img', { name: 'Tomato seedlings' })).toBeVisible();
  await expect(
    editor.getByRole('img', { name: 'Screenshot of How to Grow Tomatoes' }),
  ).toBeVisible();
  const info = page.getByRole('complementary', { name: 'Metadata' });
  if (!(await info.isVisible())) await page.getByTestId('note-tab-info').click();
  await expect(
    info.locator('[data-testid="property"][data-property="source"] [data-testid="property-value"]'),
  ).toHaveValue(`${origin}/veg/tomatoes`);
  await holdForProof(page, 3_000);

  // In git: the note with its source, the pictures and the screenshot as attachments.
  await app.close();
  opened.splice(0);
  const file = await fileNamed(remote, 'How to Grow Tomatoes.md');
  expect(file).toMatch(/^Inbox\//);
  const markdown = repositoryFile(remote, file);
  expect(markdown).toContain(`source: ${origin}/veg/tomatoes`);
  expect(markdown).toContain(`<${origin}/moved>`);
  expect(markdown).toMatch(/^## Sowing$/m);
  expect(markdown).toMatch(/^## Screenshot$/m);
  expect(markdown).toMatch(
    /!\[Screenshot of How to Grow Tomatoes\]\(\.\.\/attachments\/[0-9a-f]{64}\.jpg\)/,
  );
  expect(
    repositoryFiles(remote).filter((path) => /attachments\/[0-9a-f]{64}\.png$/.test(path)),
  ).toHaveLength(1);
  expect(launched.errors).toEqual([]);
});

test('a page that can’t be saved keeps the capture; Save Link Only saves it as typed', async () => {
  const launched = await start();
  const { app } = launched;
  const { remote } = await gitNotebook(launched);
  const tag = `l${Date.now().toString(36)}`;

  const capture = await openCapture(app);
  await capture.getByRole('radio', { name: 'Today’s Note' }).check();
  await capture.getByTestId('capture-text').fill(`${origin}/gone ${tag}`);
  await capture.keyboard.press(SAVE);
  await expect(capture.getByRole('alert')).toHaveText(
    'Couldn’t save the page: the site answered 404.',
  );
  await expect(capture.getByTestId('capture-try-again')).toHaveText('Try Again');
  await expect(capture.getByTestId('capture-text')).toHaveValue(`${origin}/gone ${tag}`);
  await holdForProof(capture);
  await still(capture, 'capture-window');
  await capture.getByTestId('capture-link-only').click();
  await expect.poll(() => captureVisible(app)).toBe(false);
  await app.close();
  opened.splice(0);
  const daily = repositoryFiles(remote).find(
    (path) => path.endsWith('.md') && repositoryFile(remote, path).includes(`/gone ${tag}`),
  );
  expect(daily).toBeTruthy();
  expect(repositoryFile(remote, daily!)).toMatch(/## Captures/);
});

test('Settings → Quick Capture → Links sets where the boxes start', async () => {
  const launched = await start();
  const { app, page } = launched;
  await gitNotebook(launched);
  await page.evaluate(() => window.history.pushState(null, '', '/settings/quick-capture'));
  await page.evaluate(() => window.dispatchEvent(new PopStateEvent('popstate')));
  const links = page.getByTestId('capture-clip-settings');
  await expect(links.getByRole('switch', { name: 'Save Page Text' })).toBeChecked();
  await expect(links.getByRole('switch', { name: 'Save Screenshot' })).not.toBeChecked();
  await links.getByRole('switch', { name: 'Save Page Text' }).uncheck();
  await links.getByRole('switch', { name: 'Save Screenshot' }).check();
  await holdForProof(page);
  const capture = await openCapture(app);
  await capture.getByTestId('capture-text').fill(`${origin}/veg/tomatoes`);
  await expect(capture.getByRole('checkbox', { name: 'Save Page Text' })).not.toBeChecked();
  await expect(capture.getByRole('checkbox', { name: 'Save Screenshot' })).toBeChecked();
  expect(launched.errors).toEqual([]);
});
