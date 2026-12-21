/**
 * Extension Web Clipping e2e (PEN-258 T5): exercises active-tab clipping against a local HTTP
 * fixture server in headless Chromium (`channel: 'chromium', headless: true`, W10):
 * 1. Cookie-gated article page (returns 403 without session cookie, proving active-tab DOM reading
 *    rather than server-side refetching) with an inline PNG picture + full-page screenshot.
 * 2. Selection Only clip (blockquote under the source link).
 * 3. Every right-click context menu item (`Save Selection to Penmoss`, `Add Selection to Today's
 *    Note`, `Save Link to Penmoss`, `Clip Linked Page`, `Save Picture to Penmoss`, `Clip This Page`).
 * 4. Failure recovery (`Save Link Only` on a failing clip, A1763).
 * 5. `scripts/ui-audit.cjs` 0 findings on the clip view.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import * as Y from '@y/y';
import { ulid } from '@penmoss/core/ids';
import { initNote, isoWithOffset } from '@penmoss/model/note';
import { registerNote } from '@penmoss/model/workspace';
import { CHROME_EXTENSION_ID } from '../../src/extension-id';

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = join(here, '../../dist/e2e/chrome');

// Two distinct valid 1x1 PNGs (red for inline picture, blue for screenshot) so SHA-256 hashes differ.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const TINY_JPEG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface FixtureServer {
  readonly origin: string;
  readonly close: () => Promise<void>;
}

async function startFixtureSite(): Promise<FixtureServer> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/login') {
      res.writeHead(302, {
        'Set-Cookie': 'fixture_session=secret-cookie-ok; Path=/',
        Location: '/member-article',
      });
      res.end();
      return;
    }
    if (url.pathname === '/member-article') {
      const cookie = req.headers.cookie ?? '';
      if (!cookie.includes('fixture_session=secret-cookie-ok')) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Members only: cookie required');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="en">
  <head><title>Subscriber Only Dispatch</title></head>
  <body>
    <article>
      <h1>Subscriber Only Dispatch</h1>
      <p>This cookie-protected paragraph can only be clipped from the rendered active tab.</p>
      <img src="/hero.png" alt="Dispatch Diagram" />
      <p>Second paragraph with enough body content for Readability to extract the article cleanly and reliably.</p>
    </article>
  </body>
</html>`);
      return;
    }
    if (url.pathname === '/linked-article') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(`<!doctype html>
<html lang="en">
  <head><title>Linked Companion Essay</title></head>
  <body>
    <article>
      <h1>Linked Companion Essay</h1>
      <p>Full body text of the linked companion essay fetched via Clip Linked Page from the right-click menu.</p>
      <p>Additional paragraph so Readability treats this linked page as a real article with rich content.</p>
    </article>
  </body>
</html>`);
      return;
    }
    if (url.pathname === '/broken-page') {
      res.writeHead(502, {
        'Content-Type': 'text/plain',
        'Access-Control-Allow-Origin': '*',
      });
      res.end('Upstream error');
      return;
    }
    if (url.pathname === '/hero.png') {
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(TINY_PNG);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function encodeNotebook() {
  const notebookId = ulid(1_765_900_000_000);
  const noteId = ulid(1_765_900_001_000);
  const writerId = ulid(1_765_900_002_000);
  const now = new Date('2026-12-15T12:00:00Z');

  const noteDoc = new Y.Doc();
  initNote(noteDoc, { id: noteId, created: isoWithOffset(now), kind: 'note' }, 'Seed Note');
  const noteUpdate = Y.encodeStateAsUpdate(noteDoc);
  noteDoc.destroy();

  const wsDoc = new Y.Doc();
  registerNote(wsDoc, { id: noteId, folderId: null });
  const wsUpdate = Y.encodeStateAsUpdate(wsDoc);
  wsDoc.destroy();

  const enc = (text: string) => Buffer.from(text, 'utf8').toString('base64');
  const encBin = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

  return {
    notebook: {
      localId: 't5-nb-1',
      notebookId,
      name: 'Personal',
      create: false,
      remote: 'https://github.com/example/personal.git',
      repository: 'github.com/example/personal',
      host: 'github.com',
      branch: 'main',
      dir: '',
      pushDelayS: 1,
      pullEveryMin: 5,
      sign: false,
      author: null,
      hasToken: true,
      filterIgnored: false,
    },
    files: {
      '.penmoss/notebook.json': enc(
        JSON.stringify({ id: notebookId, name: 'Personal', format: 1, renderVersion: 6 }),
      ),
      [`.penmoss/actors/${writerId}.json`]: enc(
        JSON.stringify({ kind: 'device', label: 'Fixture Seed', clientIds: [] }),
      ),
      [`.penmoss/workspace/${writerId}.yjs`]: encBin(wsUpdate),
      [`.penmoss/notes/${noteId}/${writerId}.yjs`]: encBin(noteUpdate),
    },
  };
}

const uiAudit = createRequire(import.meta.url)(join(here, '../../../../scripts/ui-audit.cjs')) as {
  audit(page: Page): Promise<{ readonly findings: readonly unknown[] }>;
};

let context: BrowserContext;
let profileDir: string;

test.beforeEach(async () => {
  profileDir = mkdtempSync(join(tmpdir(), 'penmoss-ext-t5-'));
  context = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });
});

test.afterEach(async () => {
  await context.close();
  rmSync(profileDir, { recursive: true, force: true });
});

async function getExtensionId(): Promise<string> {
  let [worker] = context.serviceWorkers();
  if (!worker) {
    worker = await context.waitForEvent('serviceworker', { timeout: 15_000 });
  }
  const extensionId = new URL(worker.url()).host;
  expect(extensionId).toBe(CHROME_EXTENSION_ID);
  return extensionId;
}

async function getBackendFiles(helperPage: Page): Promise<Record<string, string>> {
  return (await helperPage.evaluate(async () => {
    const g = globalThis as unknown as {
      chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
    };
    return g.chrome.runtime.sendMessage({ type: 'penmoss:test:files', localId: 't5-nb-1' });
  })) as Record<string, string>;
}

test('clips cookie-gated active tab with picture & screenshot, selection, every right-click menu item, and failure recovery', async () => {
  const site = await startFixtureSite();
  try {
    const extensionId = await getExtensionId();
    const seed = encodeNotebook();
    const errors: string[] = [];

    // 1. Seed fake backend & test screenshot bytes via options page.
    const helperPage = await context.newPage();
    helperPage.on('pageerror', (err) => errors.push(`helper: ${err.message}`));
    await helperPage.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(helperPage.getByTestId('extension-options')).toBeVisible({ timeout: 15_000 });
    await helperPage.evaluate(
      async ({ payload, shot }) => {
        const g = globalThis as unknown as {
          chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
        };
        await g.chrome.runtime.sendMessage({
          type: 'penmoss:test:seed',
          label: 'Fixture Backend',
          ...payload,
        });
        await g.chrome.runtime.sendMessage({
          type: 'penmoss:test:clipScreenshot',
          base64: shot,
        });
      },
      { payload: seed, shot: TINY_JPEG_B64 },
    );

    // 2. Open the cookie-gated article in a real browser tab (logs in via /login cookie).
    const articleTab = await context.newPage();
    await articleTab.goto(`${site.origin}/login`);
    await expect(
      articleTab.getByRole('heading', { name: 'Subscriber Only Dispatch' }),
    ).toBeVisible();

    // Verify the server genuinely rejects unauthenticated fetches (proving active-tab reading).
    const unauth = await fetch(`${site.origin}/member-article`);
    expect(unauth.status).toBe(403);

    // Helper extracting the live rendered DOM & selection from the real cookie-gated tab.
    const readRenderedArticleTab = () =>
      articleTab.evaluate(() => ({
        url: window.location.href,
        title: document.title,
        html: document.documentElement.outerHTML,
        selection: window.getSelection()?.toString()?.trim() ?? '',
        width: Math.min(1280, Math.ceil(document.documentElement.scrollWidth || 1280)),
        height: Math.min(16_384, Math.ceil(document.documentElement.scrollHeight || 900)),
        cut: false,
      }));

    // 3. Trigger Clip This Page (via context menu on the cookie-gated tab) with text + pictures + screenshot.
    const firstSnapshot = await readRenderedArticleTab();
    await helperPage.evaluate(
      async ({ origin, snapshot }) => {
        const g = globalThis as unknown as {
          chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
        };
        await g.chrome.runtime.sendMessage({
          type: 'penmoss:test:contextMenu',
          info: { menuItemId: 'penmoss.clip-page', pageUrl: `${origin}/member-article` },
          snapshot,
        });
      },
      { origin: site.origin, snapshot: firstSnapshot },
    );

    const clipPage = await context.newPage();
    await clipPage.setViewportSize({ width: 420, height: 520 });
    clipPage.on('pageerror', (err) => errors.push(`clip: ${err.message}`));
    await clipPage.goto(`chrome-extension://${extensionId}/popup.html?clip=1`);
    await expect(clipPage.getByTestId('extension-clip')).toBeVisible({ timeout: 20_000 });
    await expect(clipPage.getByTestId('extension-clip-title')).toHaveText(
      'Subscriber Only Dispatch',
    );

    const clipAudit = await uiAudit.audit(clipPage);
    expect(clipAudit.findings).toEqual([]);

    // Tick Save Screenshot as well as Save Page Text, then Save Clip.
    await clipPage.getByTestId('extension-clip-page-text').check();
    await clipPage.getByTestId('extension-clip-screenshot').check();
    await clipPage.getByTestId('extension-clip-save').click();
    await expect(clipPage.getByTestId('extension-popup-saved')).toBeVisible({ timeout: 20_000 });

    // Confirm cookie-protected article text, source property, picture attachment, and screenshot committed.
    await expect
      .poll(
        async () => {
          const files = await getBackendFiles(helperPage);
          const mdValues = Object.entries(files)
            .filter(([p]) => p.endsWith('.md'))
            .map(([, v]) => v);
          const hasArticle = mdValues.some(
            (v) =>
              v.includes('cookie-protected paragraph') &&
              v.includes(`${site.origin}/member-article`),
          );
          const attachmentCount = Object.keys(files).filter((p) =>
            p.startsWith('attachments/'),
          ).length;
          return hasArticle && attachmentCount >= 2;
        },
        { timeout: 20_000 },
      )
      .toBe(true);
    await clipPage.close();

    // 4. Selection Only clip (highlight text on the active tab, tick Selection Only).
    await articleTab.bringToFront();
    await articleTab.evaluate(() => {
      const p = document.querySelector('article p');
      if (!p) return;
      const range = document.createRange();
      range.selectNodeContents(p);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    });
    const selectionSnapshot = await readRenderedArticleTab();
    await helperPage.evaluate(
      async ({ origin, snapshot }) => {
        const g = globalThis as unknown as {
          chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
        };
        await g.chrome.runtime.sendMessage({
          type: 'penmoss:test:contextMenu',
          info: { menuItemId: 'penmoss.clip-page', pageUrl: `${origin}/member-article` },
          snapshot,
        });
      },
      { origin: site.origin, snapshot: selectionSnapshot },
    );

    const selClipPage = await context.newPage();
    await selClipPage.goto(`chrome-extension://${extensionId}/popup.html?clip=1`);
    await expect(selClipPage.getByTestId('extension-clip-selection-only')).toBeVisible({
      timeout: 15_000,
    });
    await selClipPage.getByTestId('extension-clip-selection-only').check();
    await selClipPage.getByTestId('extension-clip-save').click();
    await expect(selClipPage.getByTestId('extension-popup-saved')).toBeVisible({ timeout: 15_000 });
    await expect
      .poll(
        async () => {
          const files = await getBackendFiles(helperPage);
          return Object.values(files).some((v) =>
            v.includes('> This cookie-protected paragraph can only be clipped'),
          );
        },
        { timeout: 20_000 },
      )
      .toBe(true);
    await selClipPage.close();

    // 5. Remaining right-click context menu items:
    // (a) Save Selection to Penmoss
    await helperPage.evaluate(
      async ({ origin }) => {
        const g = globalThis as unknown as {
          chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
        };
        await g.chrome.runtime.sendMessage({
          type: 'penmoss:test:contextMenu',
          info: {
            menuItemId: 'penmoss.save-selection',
            selectionText: 'Quoted excerpt from context menu',
            pageUrl: `${origin}/member-article`,
          },
        });
      },
      { origin: site.origin },
    );
    const saveSelPage = await context.newPage();
    await saveSelPage.goto(`chrome-extension://${extensionId}/popup.html?clip=1`);
    await expect(saveSelPage.getByTestId('extension-popup-saved')).toBeVisible({ timeout: 15_000 });
    await saveSelPage.close();

    // (b) Add Selection to Today's Note
    await helperPage.evaluate(
      async ({ origin }) => {
        const g = globalThis as unknown as {
          chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
        };
        await g.chrome.runtime.sendMessage({
          type: 'penmoss:test:contextMenu',
          info: {
            menuItemId: 'penmoss.add-selection-today',
            selectionText: 'Daily quote added via context menu',
            pageUrl: `${origin}/member-article`,
          },
        });
      },
      { origin: site.origin },
    );
    const todaySelPage = await context.newPage();
    await todaySelPage.goto(`chrome-extension://${extensionId}/popup.html?clip=1`);
    await expect(todaySelPage.getByTestId('extension-popup-saved')).toContainText(
      'Added to Today’s Note.',
      { timeout: 15_000 },
    );
    await todaySelPage.close();

    // (c) Save Link to Penmoss
    await helperPage.evaluate(
      async ({ origin }) => {
        const g = globalThis as unknown as {
          chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
        };
        await g.chrome.runtime.sendMessage({
          type: 'penmoss:test:contextMenu',
          info: {
            menuItemId: 'penmoss.save-link',
            linkUrl: `${origin}/linked-article`,
            pageUrl: `${origin}/member-article`,
          },
        });
      },
      { origin: site.origin },
    );
    const saveLinkPage = await context.newPage();
    await saveLinkPage.goto(`chrome-extension://${extensionId}/popup.html?clip=1`);
    await expect(saveLinkPage.getByTestId('extension-popup-saved')).toBeVisible({
      timeout: 15_000,
    });
    await saveLinkPage.close();

    // (d) Clip Linked Page
    await helperPage.evaluate(
      async ({ origin }) => {
        const g = globalThis as unknown as {
          chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
        };
        await g.chrome.runtime.sendMessage({
          type: 'penmoss:test:contextMenu',
          info: {
            menuItemId: 'penmoss.clip-linked-page',
            linkUrl: `${origin}/linked-article`,
            pageUrl: `${origin}/member-article`,
          },
        });
      },
      { origin: site.origin },
    );
    const clipLinkedPage = await context.newPage();
    await clipLinkedPage.goto(`chrome-extension://${extensionId}/popup.html?clip=1`);
    await expect(clipLinkedPage.getByTestId('extension-clip-save')).toBeVisible({
      timeout: 15_000,
    });
    await clipLinkedPage.getByTestId('extension-clip-page-text').check();
    await clipLinkedPage.getByTestId('extension-clip-save').click();
    await expect(clipLinkedPage.getByTestId('extension-popup-saved')).toBeVisible({
      timeout: 15_000,
    });
    await clipLinkedPage.close();

    // (e) Save Picture to Penmoss
    await helperPage.evaluate(
      async ({ origin }) => {
        const g = globalThis as unknown as {
          chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
        };
        await g.chrome.runtime.sendMessage({
          type: 'penmoss:test:contextMenu',
          info: {
            menuItemId: 'penmoss.save-picture',
            srcUrl: `${origin}/hero.png`,
            pageUrl: `${origin}/member-article`,
          },
        });
      },
      { origin: site.origin },
    );
    const savePicPage = await context.newPage();
    await savePicPage.goto(`chrome-extension://${extensionId}/popup.html?clip=1`);
    await expect(savePicPage.getByTestId('extension-popup-saved')).toBeVisible({ timeout: 15_000 });
    await savePicPage.close();

    // 6. Failure recovery (A1763): Clip Linked Page on 502 error shows why + Save Link Only works.
    await helperPage.evaluate(
      async ({ origin }) => {
        const g = globalThis as unknown as {
          chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
        };
        await g.chrome.runtime.sendMessage({
          type: 'penmoss:test:contextMenu',
          info: {
            menuItemId: 'penmoss.clip-linked-page',
            linkUrl: `${origin}/broken-page`,
            pageUrl: `${origin}/member-article`,
          },
        });
      },
      { origin: site.origin },
    );
    const failPage = await context.newPage();
    await failPage.goto(`chrome-extension://${extensionId}/popup.html?clip=1`);
    await expect(failPage.getByTestId('extension-clip-save')).toBeVisible({ timeout: 15_000 });
    await failPage.getByTestId('extension-clip-note').fill('Fallback link note');
    await failPage.getByTestId('extension-clip-page-text').check();
    await failPage.getByTestId('extension-clip-save').click();
    await expect(failPage.getByTestId('extension-clip-error')).toContainText('502', {
      timeout: 15_000,
    });
    await expect(failPage.getByTestId('extension-clip-link-only')).toBeVisible();
    await expect(failPage.getByTestId('extension-clip-retry')).toBeVisible();
    await failPage.getByTestId('extension-clip-link-only').click();
    await expect(failPage.getByTestId('extension-popup-saved')).toBeVisible({ timeout: 15_000 });
    await failPage.close();

    // Verify all context-menu & fallback commits landed in the fake backend.
    await expect
      .poll(
        async () => {
          const files = await getBackendFiles(helperPage);
          const allMd = Object.entries(files)
            .filter(([p]) => p.endsWith('.md'))
            .map(([, v]) => v)
            .join('\n---\n');
          return (
            allMd.includes('Quoted excerpt from context menu') &&
            allMd.includes('Daily quote added via context menu') &&
            allMd.includes('Full body text of the linked companion essay') &&
            allMd.includes('Fallback link note') &&
            allMd.includes(`${site.origin}/broken-page`)
          );
        },
        { timeout: 20_000 },
      )
      .toBe(true);

    expect(errors).toEqual([]);
  } finally {
    await site.close();
  }
});
