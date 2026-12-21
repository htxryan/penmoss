/**
 * Extension shell e2e (PEN-254 T1): loads the real built MV3 Chrome extension unpacked in
 * headless Chromium (`--headless=new`, never opening a window on Ryan's Mac, W10), verifies the
 * pinned extension ID, seeds a real fixture git notebook in the fake backend, opens the panel
 * and confirms the fixture note renders cleanly, and checks the options page shell.
 */
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type BrowserContext } from '@playwright/test';
import * as Y from '@y/y';
import { ulid } from '@penmoss/core/ids';
import { initNote, isoWithOffset } from '@penmoss/model/note';
import { appendMarkdown } from '@penmoss/model/capture';
import { registerNote } from '@penmoss/model/workspace';
import { CHROME_EXTENSION_ID } from '../../src/extension-id';

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = join(here, '../../dist/e2e/chrome');

function encodeFixtureNotebook() {
  const notebookId = ulid(1_765_700_000_000);
  const noteId = ulid(1_765_700_001_000);
  const writerId = ulid(1_765_700_002_000);
  const now = new Date('2026-12-14T12:00:00Z');

  const noteDoc = new Y.Doc();
  initNote(
    noteDoc,
    { id: noteId, created: isoWithOffset(now), kind: 'note' },
    'Extension Fixture Note',
  );
  appendMarkdown(noteDoc, 'Hello from the unpacked Penmoss extension fixture.', true);
  const noteUpdate = Y.encodeStateAsUpdate(noteDoc);
  noteDoc.destroy();

  const wsDoc = new Y.Doc();
  registerNote(wsDoc, { id: noteId, folderId: null });
  const wsUpdate = Y.encodeStateAsUpdate(wsDoc);
  wsDoc.destroy();

  const enc = (text: string) => Buffer.from(text, 'utf8').toString('base64');
  const encBin = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

  const files: Record<string, string> = {
    '.penmoss/notebook.json': enc(
      JSON.stringify({ id: notebookId, name: 'Fixture Notebook', format: 1, renderVersion: 6 }),
    ),
    [`.penmoss/actors/${writerId}.json`]: enc(
      JSON.stringify({ kind: 'device', label: 'Fixture Seed', clientIds: [] }),
    ),
    [`.penmoss/workspace/${writerId}.yjs`]: encBin(wsUpdate),
    [`.penmoss/notes/${noteId}/${writerId}.yjs`]: encBin(noteUpdate),
  };

  return {
    notebook: {
      localId: 'fixture-1',
      notebookId,
      name: 'Fixture Notebook',
      create: false,
      remote: 'https://github.com/example/fixture.git',
      repository: 'github.com/example/fixture',
      host: 'github.com',
      branch: 'main',
      dir: '',
      pushDelayS: 5,
      pullEveryMin: 1,
      sign: false,
      author: null,
      hasToken: true,
      filterIgnored: false,
    },
    files,
  };
}

let context: BrowserContext;
let profileDir: string;

test.beforeEach(async () => {
  profileDir = mkdtempSync(join(tmpdir(), 'penmoss-ext-e2e-'));
  // `channel: 'chromium'` + `headless: true` uses Chromium's new headless mode, which loads MV3
  // extensions without opening any visible window on Ryan's Mac (W10).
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

test('loads unpacked extension with pinned ID, opens fixture notebook in panel, and renders options', async () => {
  let [worker] = context.serviceWorkers();
  if (!worker) {
    worker = await context.waitForEvent('serviceworker', { timeout: 15_000 });
  }
  const extensionId = new URL(worker.url()).host;
  expect(extensionId).toBe(CHROME_EXTENSION_ID);

  const errors: string[] = [];
  const optionsPage = await context.newPage();
  optionsPage.on('pageerror', (err) => {
    errors.push(err.message);
    console.error('[options pageerror]', err.message);
  });
  optionsPage.on('console', (msg) => {
    if (msg.type() === 'error') console.error('[options console.error]', msg.text());
  });

  await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(optionsPage.getByTestId('extension-options')).toBeVisible({ timeout: 15_000 });
  await expect(optionsPage.getByRole('heading', { name: 'Browser Extension' })).toBeVisible();
  await expect(optionsPage.getByText('Keyboard Shortcuts')).toBeVisible();

  const uiAudit = createRequire(import.meta.url)(
    join(here, '../../../../scripts/ui-audit.cjs'),
  ) as {
    audit(page: typeof optionsPage): Promise<{ readonly findings: readonly unknown[] }>;
  };
  const optionsAudit = await uiAudit.audit(optionsPage);
  expect(optionsAudit.findings).toEqual([]);

  // Seed a fixture notebook into the background worker's fake backend.
  const seed = encodeFixtureNotebook();
  await optionsPage.evaluate(async (payload) => {
    const g = globalThis as unknown as {
      chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
    };
    await g.chrome.runtime.sendMessage({
      type: 'penmoss:test:seed',
      label: 'Fixture Backend',
      ...payload,
    });
  }, seed);

  // Open the extension panel and verify the fixture notebook and note load via Choose Note….
  const panelPage = await context.newPage();
  panelPage.on('pageerror', (err) => errors.push(err.message));
  await panelPage.goto(`chrome-extension://${extensionId}/panel.html`);

  await expect(panelPage.getByTestId('extension-panel')).toBeVisible({ timeout: 20_000 });
  await panelPage.getByTestId('extension-choose-note').click();
  await expect(panelPage.getByText('Extension Fixture Note').first()).toBeVisible({
    timeout: 15_000,
  });
  await panelPage.getByText('Extension Fixture Note').first().click();
  await expect(
    panelPage.getByText('Hello from the unpacked Penmoss extension fixture.'),
  ).toBeVisible({ timeout: 15_000 });

  expect(errors).toEqual([]);
});
