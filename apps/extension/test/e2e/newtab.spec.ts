/**
 * Extension Journal as New Tab e2e (PEN-261 T6):
 * 1. With **Journal as New Tab** off (default), opening `newtab.html` hands over immediately to
 *    Chromium's native `chrome://new-tab-page/` without rendering Penmoss.
 * 2. Enabling **Journal as New Tab** in `options.html` makes `newtab.html` show Today's note in
 *    the real `@penmoss/editor` with Quick Access beside it, supports clicking Quick Access notes,
 *    and passes `scripts/ui-audit.cjs` with 0 findings.
 */
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import * as Y from '@y/y';
import { ulid } from '@penmoss/core/ids';
import { QUICK_ACCESS_SETTING } from '@penmoss/core/quick-access';
import { appendMarkdown } from '@penmoss/model/capture';
import { initNote, isoWithOffset } from '@penmoss/model/note';
import { DEVICE_MAP, registerNote, setSetting } from '@penmoss/model/workspace';
import { CHROME_EXTENSION_ID } from '../../src/extension-id';

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = join(here, '../../dist/e2e/chrome');

function encodeNewTabFixture() {
  const notebookId = ulid(1_766_000_000_000);
  const pinnedId = ulid(1_766_000_001_000);
  const writerId = ulid(1_766_000_002_000);
  const now = new Date('2026-12-15T12:00:00Z');

  const noteDoc = new Y.Doc();
  initNote(noteDoc, { id: pinnedId, created: isoWithOffset(now), kind: 'note' }, 'Daily Checklist');
  appendMarkdown(noteDoc, 'Pinned note opened from New Tab Quick Access.', true);
  const noteUpdate = Y.encodeStateAsUpdate(noteDoc);
  noteDoc.destroy();

  const wsDoc = new Y.Doc();
  registerNote(wsDoc, { id: pinnedId, folderId: null });
  setSetting(wsDoc, DEVICE_MAP, QUICK_ACCESS_SETTING, [pinnedId]);
  const wsUpdate = Y.encodeStateAsUpdate(wsDoc);
  wsDoc.destroy();

  const enc = (text: string) => Buffer.from(text, 'utf8').toString('base64');
  const encBin = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

  return {
    pinnedId,
    notebook: {
      localId: 't6-nb-1',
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
      [`.penmoss/notes/${pinnedId}/${writerId}.yjs`]: encBin(noteUpdate),
    },
  };
}

const uiAudit = createRequire(import.meta.url)(join(here, '../../../../scripts/ui-audit.cjs')) as {
  audit(page: Page): Promise<{ readonly findings: readonly unknown[] }>;
};

let context: BrowserContext;
let profileDir: string;

test.beforeEach(async () => {
  profileDir = mkdtempSync(join(tmpdir(), 'penmoss-ext-t6-'));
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

test('hands over new tabs when off by default and shows editable Today note + Quick Access when enabled', async () => {
  const extensionId = await getExtensionId();
  const fixture = encodeNewTabFixture();
  const errors: string[] = [];

  const optionsPage = await context.newPage();
  optionsPage.on('pageerror', (err) => errors.push(`options: ${err.message}`));
  await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(optionsPage.getByTestId('extension-options')).toBeVisible({ timeout: 15_000 });
  await expect(optionsPage.getByTestId('extension-journal-new-tab')).not.toBeChecked();

  // Seed fixture notebook in fake backend.
  await optionsPage.evaluate(async (payload) => {
    const g = globalThis as unknown as {
      chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
    };
    await g.chrome.runtime.sendMessage({
      type: 'penmoss:test:seed',
      label: 'Fixture Backend',
      notebook: payload.notebook,
      files: payload.files,
    });
  }, fixture);

  // 1. Option OFF (default): opening newtab.html immediately hands over to Chrome's native new tab
  //    page (never staying on newtab.html and never rendering ExtensionNewTab).
  const offTab = await context.newPage();
  await offTab.goto(`chrome-extension://${extensionId}/newtab.html`).catch(() => undefined);
  const cdp = await context.newCDPSession(optionsPage);
  await expect
    .poll(
      async () => {
        const { targetInfos } = await cdp.send('Target.getTargets');
        const urls = targetInfos.map((t) => t.url);
        const leftExtension = !urls.some((u) => u.includes('/newtab.html'));
        const nativeNtp = urls.some(
          (u) => u.startsWith('chrome://new-tab-page') || u.startsWith('chrome://newtab-footer'),
        );
        return leftExtension && nativeNtp;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  await offTab.close();

  // 2. Toggle Journal as New Tab ON in Options, verify options UI audit passes.
  await optionsPage.getByTestId('extension-journal-new-tab').check();
  await expect(optionsPage.getByTestId('extension-journal-new-tab')).toBeChecked();
  const optionsAudit = await uiAudit.audit(optionsPage);
  expect(optionsAudit.findings).toEqual([]);

  // 3. Open newtab.html -> shows Today's editable note + Quick Access rail.
  const onTab = await context.newPage();
  await onTab.setViewportSize({ width: 1280, height: 800 });
  onTab.on('pageerror', (err) => errors.push(`newtab: ${err.message}`));
  await onTab.goto(`chrome-extension://${extensionId}/newtab.html`);

  await expect(onTab.getByTestId('extension-newtab')).toBeVisible({ timeout: 20_000 });
  await expect(onTab.getByTestId('extension-newtab-qa')).toBeVisible();
  await expect(onTab.getByTestId(`extension-newtab-qa-${fixture.pinnedId}`)).toBeVisible({
    timeout: 15_000,
  });

  // Edit Today's note directly in the new tab.
  const editor = onTab.locator('.ProseMirror').first();
  await expect(editor).toBeVisible({ timeout: 20_000 });
  await editor.click();
  await onTab.keyboard.type('Written straight from Journal as New Tab.');

  await expect
    .poll(
      async () => {
        const files = (await optionsPage.evaluate(async () => {
          const g = globalThis as unknown as {
            chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
          };
          return g.chrome.runtime.sendMessage({
            type: 'penmoss:test:files',
            localId: 't6-nb-1',
          });
        })) as Record<string, string>;
        return Object.values(files).some((content) =>
          content.includes('Written straight from Journal as New Tab.'),
        );
      },
      { timeout: 20_000 },
    )
    .toBe(true);

  const newTabAudit = await uiAudit.audit(onTab);
  expect(newTabAudit.findings).toEqual([]);

  // Click Quick Access note -> opens it in the new tab editor.
  await onTab.getByTestId(`extension-newtab-qa-${fixture.pinnedId}`).click();
  await expect(onTab.getByText('Pinned note opened from New Tab Quick Access.')).toBeVisible({
    timeout: 15_000,
  });

  expect(errors).toEqual([]);
});
