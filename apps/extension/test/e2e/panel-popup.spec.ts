/**
 * Extension Side Panel, Quick Capture Popup, and Open Notes In e2e (PEN-257 T4).
 *
 * Runs headless (`channel: 'chromium', headless: true`, W10) against the real built MV3 extension:
 * 1. Edits Today's note in the side panel and verifies the commit reaches the fake backend.
 * 2. Switches to This Week and chooses a designated note via Quick Access and via key/title
 *    filter (`PEN-253`), verifying persistence across panel reload and Base hand-off card.
 * 3. Saves a Quick Capture in `popup.html` and verifies the commit reaches the backend.
 * 4. Verifies every `Open Notes In` option (`Mac App If Running`, `Browser App`, `Extension Page`),
 *    including full-tab `note.html` editing.
 * 5. Runs `scripts/ui-audit.cjs` across panel, popup, options, and note pages with 0 findings.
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

function encodeT4Fixture() {
  const notebookId = ulid(1_765_800_000_000);
  const pinnedNoteId = ulid(1_765_800_001_000);
  const keyedNoteId = ulid(1_765_800_002_000);
  const baseNoteId = ulid(1_765_800_003_000);
  const writerId = ulid(1_765_800_004_000);
  const now = new Date('2026-12-15T12:00:00Z');

  const makeNote = (
    id: string,
    title: string,
    body: string,
    extra: { key?: string; kind?: 'note' | 'base' } = {},
  ) => {
    const doc = new Y.Doc();
    initNote(
      doc,
      {
        id,
        created: isoWithOffset(now),
        kind: extra.kind ?? 'note',
        ...(extra.key ? { key: extra.key } : {}),
      },
      title,
    );
    if (body) appendMarkdown(doc, body, true);
    const update = Y.encodeStateAsUpdate(doc);
    doc.destroy();
    return update;
  };

  const pinnedUpdate = makeNote(
    pinnedNoteId,
    'Morning Checklist',
    'Quick Access pinned note body.',
  );
  const keyedUpdate = makeNote(
    keyedNoteId,
    'Browser Extension Roadmap',
    'Tracked work for PEN-253 side panel.',
    { key: 'PEN-253' },
  );
  const baseUpdate = makeNote(baseNoteId, 'Backlog Base', '', { kind: 'base' });

  const wsDoc = new Y.Doc();
  registerNote(wsDoc, { id: pinnedNoteId, folderId: null });
  registerNote(wsDoc, { id: keyedNoteId, folderId: null });
  registerNote(wsDoc, { id: baseNoteId, folderId: null });
  setSetting(wsDoc, DEVICE_MAP, QUICK_ACCESS_SETTING, [pinnedNoteId]);
  const wsUpdate = Y.encodeStateAsUpdate(wsDoc);
  wsDoc.destroy();

  const enc = (text: string) => Buffer.from(text, 'utf8').toString('base64');
  const encBin = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

  const files: Record<string, string> = {
    '.penmoss/notebook.json': enc(
      JSON.stringify({ id: notebookId, name: 'Personal', format: 1, renderVersion: 6 }),
    ),
    [`.penmoss/actors/${writerId}.json`]: enc(
      JSON.stringify({ kind: 'device', label: 'Fixture Seed', clientIds: [] }),
    ),
    [`.penmoss/workspace/${writerId}.yjs`]: encBin(wsUpdate),
    [`.penmoss/notes/${pinnedNoteId}/${writerId}.yjs`]: encBin(pinnedUpdate),
    [`.penmoss/notes/${keyedNoteId}/${writerId}.yjs`]: encBin(keyedUpdate),
    [`.penmoss/notes/${baseNoteId}/${writerId}.yjs`]: encBin(baseUpdate),
  };

  return {
    pinnedNoteId,
    keyedNoteId,
    baseNoteId,
    notebook: {
      localId: 't4-nb-1',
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
    files,
  };
}

const uiAudit = createRequire(import.meta.url)(join(here, '../../../../scripts/ui-audit.cjs')) as {
  audit(page: Page): Promise<{ readonly findings: readonly unknown[] }>;
};

let context: BrowserContext;
let profileDir: string;

test.beforeEach(async () => {
  profileDir = mkdtempSync(join(tmpdir(), 'penmoss-ext-t4-'));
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

/** Seeds a simulated native host (Mac App Running) and relay auth, from the extension's own page. */
async function seedNativeHost(page: Page, fixture: ReturnType<typeof encodeT4Fixture>) {
  await page.evaluate(async (payload) => {
    const g = globalThis as unknown as {
      chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
    };
    await g.chrome.runtime.sendMessage({
      type: 'penmoss:test:native',
      action: 'seed',
      version: '0.9.1',
      appRunning: true,
      notebook: payload.notebook,
      files: payload.files,
    });
    await g.chrome.runtime.sendMessage({
      type: 'penmoss:relay:setAuth',
      auth: {
        relayUrl: 'https://relay.example.test',
        token: 'test-token',
        login: 'ryan',
        browserId: 'ext-browser-t4',
        label: 'Chrome Extension',
      },
    });
  }, fixture);
}

test('panel edits Today, switches to This Week and designated notes with persistence, popup saves capture, and Open Notes In routes cleanly', async () => {
  const extensionId = await getExtensionId();
  const fixture = encodeT4Fixture();
  const errors: string[] = [];

  const optionsPage = await context.newPage();
  optionsPage.on('pageerror', (err) => errors.push(`options: ${err.message}`));
  await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(optionsPage.getByTestId('extension-options')).toBeVisible({ timeout: 15_000 });

  await seedNativeHost(optionsPage, fixture);

  // Open side panel at realistic side-panel dimensions.
  const panelPage = await context.newPage();
  await panelPage.setViewportSize({ width: 420, height: 820 });
  panelPage.on('pageerror', (err) => errors.push(`panel: ${err.message}`));
  await panelPage.goto(`chrome-extension://${extensionId}/panel.html`);

  await expect(panelPage.getByTestId('extension-panel')).toBeVisible({ timeout: 20_000 });
  await expect(panelPage.getByTestId('extension-panel-status')).toContainText('Through This Mac', {
    timeout: 15_000,
  });

  // 1. Edit Today's note in the real editor and assert the commit lands at the backend.
  const editor = panelPage.locator('.ProseMirror').first();
  await expect(editor).toBeVisible({ timeout: 20_000 });
  await editor.click();
  await panelPage.keyboard.type('Side panel journal line from T4 e2e.');

  await expect
    .poll(
      async () => {
        const files = (await optionsPage.evaluate(async () => {
          const g = globalThis as unknown as {
            chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
          };
          return g.chrome.runtime.sendMessage({
            type: 'penmoss:test:files',
            localId: 't4-nb-1',
          });
        })) as Record<string, string>;
        return Object.values(files).some((content) =>
          content.includes('Side panel journal line from T4 e2e.'),
        );
      },
      { timeout: 20_000 },
    )
    .toBe(true);

  // Audit the panel screen for UX conventions.
  const panelAudit = await uiAudit.audit(panelPage);
  expect(panelAudit.findings).toEqual([]);

  // 2. Switch to This Week, then choose a designated note via Quick Access AND via key filter (`PEN-253`).
  await panelPage.getByTestId('extension-tab-week').click();
  await expect(panelPage.getByTestId('extension-tab-week')).toHaveAttribute('aria-pressed', 'true');
  await expect(panelPage.getByTestId('note-title')).toBeVisible({ timeout: 15_000 });

  await panelPage.getByTestId('extension-choose-note').click();
  await expect(panelPage.getByTestId(`extension-picker-qa-${fixture.pinnedNoteId}`)).toBeVisible();
  await panelPage.getByTestId(`extension-picker-qa-${fixture.pinnedNoteId}`).click();
  await expect(panelPage.getByText('Quick Access pinned note body.')).toBeVisible({
    timeout: 15_000,
  });

  // Filter by note key `PEN-253` and choose it; verify it persists across reload.
  await panelPage.getByTestId('extension-choose-note').click();
  await panelPage.getByTestId('extension-note-filter').fill('PEN-253');
  await expect(panelPage.getByTestId(`extension-picker-note-${fixture.keyedNoteId}`)).toBeVisible();
  await panelPage.getByTestId(`extension-picker-note-${fixture.keyedNoteId}`).click();
  await expect(panelPage.getByText('Tracked work for PEN-253 side panel.')).toBeVisible({
    timeout: 15_000,
  });

  await panelPage.reload();
  await expect(panelPage.getByTestId('extension-tab-designated')).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 15_000 },
  );
  await expect(panelPage.getByText('Tracked work for PEN-253 side panel.')).toBeVisible({
    timeout: 15_000,
  });

  // Base note shows clean hand-off card rather than bundling full Bases runtime.
  await panelPage.getByTestId('extension-choose-note').click();
  await panelPage.getByTestId('extension-note-filter').fill('Backlog Base');
  await panelPage.getByTestId(`extension-picker-note-${fixture.baseNoteId}`).click();
  await expect(panelPage.getByTestId('extension-panel-handoff')).toBeVisible({ timeout: 15_000 });

  // Switch back to the keyed note so Open Notes In tests open a normal note.
  await panelPage.getByTestId('extension-choose-note').click();
  await panelPage.getByTestId('extension-note-filter').fill('PEN-253');
  await panelPage.getByTestId(`extension-picker-note-${fixture.keyedNoteId}`).click();
  await expect(panelPage.getByText('Tracked work for PEN-253 side panel.')).toBeVisible({
    timeout: 15_000,
  });

  // 3. Verify all three Open Notes In options:
  // (a) Default: Mac App If Running -> sends penmoss://note/<id> to native host.
  await panelPage.getByTestId('extension-panel-open').click();
  await expect
    .poll(async () => {
      const opened = (await optionsPage.evaluate(async () => {
        const g = globalThis as unknown as {
          chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
        };
        return g.chrome.runtime.sendMessage({ type: 'penmoss:test:native', action: 'opened' });
      })) as string[];
      return opened;
    })
    .toContain(`penmoss://note/${fixture.keyedNoteId}`);

  // (b) Browser App -> opens https://relay.example.test/app/notes/<id>.
  await context.route('https://relay.example.test/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Relay Browser App</h1>' }),
  );
  await optionsPage.getByTestId('extension-open-in').selectOption('browser-app');
  const optionsAudit = await uiAudit.audit(optionsPage);
  expect(optionsAudit.findings).toEqual([]);

  // Wait briefly for BroadcastChannel prefs sync, then click Open in Penmoss.
  await panelPage.waitForTimeout(150);
  const browserAppPopupPromise = context.waitForEvent('page');
  await panelPage.getByTestId('extension-panel-open').click();
  const browserAppTab = await browserAppPopupPromise;
  expect(browserAppTab.url()).toContain(`relay.example.test/app/notes/${fixture.keyedNoteId}`);
  await browserAppTab.close();

  // (c) Extension Page -> opens chrome-extension://<id>/note.html?note=<id> and renders the note.
  await optionsPage.getByTestId('extension-open-in').selectOption('extension-page');
  await panelPage.waitForTimeout(150);
  const noteTabPromise = context.waitForEvent('page');
  await panelPage.getByTestId('extension-panel-open').click();
  const noteTab = await noteTabPromise;
  noteTab.on('pageerror', (err) => errors.push(`note: ${err.message}`));
  expect(noteTab.url()).toContain(`note.html?note=${fixture.keyedNoteId}`);
  await expect(noteTab.getByTestId('extension-note-page')).toBeVisible({ timeout: 20_000 });
  await expect(noteTab.getByText('Tracked work for PEN-253 side panel.')).toBeVisible({
    timeout: 15_000,
  });
  const noteAudit = await uiAudit.audit(noteTab);
  expect(noteAudit.findings).toEqual([]);
  await noteTab.close();

  // 4. Quick Capture popup saves a capture and commits it to the backend.
  const popupPage = await context.newPage();
  await popupPage.setViewportSize({ width: 400, height: 480 });
  popupPage.on('pageerror', (err) => errors.push(`popup: ${err.message}`));
  await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popupPage.getByTestId('extension-popup')).toBeVisible({ timeout: 20_000 });
  const captureField = popupPage.locator('textarea').first();
  await expect(captureField).toBeVisible({ timeout: 15_000 });

  const popupAudit = await uiAudit.audit(popupPage);
  expect(popupAudit.findings).toEqual([]);

  await captureField.fill('Quick capture note saved from T4 popup.');
  await popupPage.getByRole('button', { name: 'Save' }).click();
  await expect(popupPage.getByTestId('extension-popup-saved')).toBeVisible({ timeout: 15_000 });

  await expect
    .poll(
      async () => {
        const files = (await optionsPage.evaluate(async () => {
          const g = globalThis as unknown as {
            chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
          };
          return g.chrome.runtime.sendMessage({
            type: 'penmoss:test:files',
            localId: 't4-nb-1',
          });
        })) as Record<string, string>;
        return Object.values(files).some((content) =>
          content.includes('Quick capture note saved from T4 popup.'),
        );
      },
      { timeout: 20_000 },
    )
    .toBe(true);

  expect(errors).toEqual([]);
});

test('the popup’s Side Panel button opens the browser’s side panel, and Options shows the keys set', async () => {
  const extensionId = await getExtensionId();
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(options.getByTestId('extension-options')).toBeVisible({ timeout: 15_000 });
  await seedNativeHost(options, encodeT4Fixture());

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.getByTestId('extension-popup')).toBeVisible({ timeout: 15_000 });
  await popup.getByTestId('extension-popup-open-panel').click();
  const [worker] = context.serviceWorkers();
  await expect
    .poll(
      () =>
        worker!.evaluate(async () => {
          const g = globalThis as unknown as {
            chrome: {
              runtime: { getContexts(filter: { contextTypes: string[] }): Promise<unknown[]> };
            };
          };
          return (await g.chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length;
        }),
      { timeout: 15_000 },
    )
    .toBe(1);

  const clip = await options.evaluate(async () => {
    const g = globalThis as unknown as {
      chrome: { commands: { getAll(): Promise<{ name: string; shortcut: string }[]> } };
    };
    return (await g.chrome.commands.getAll()).find((each) => each.name === 'clip-page')?.shortcut;
  });
  // Each key in its own cap, as in the app's Keyboard Shortcuts.
  const caps = options.locator('[data-setting="extension-shortcut-clip"] kbd');
  expect(clip, 'Chrome set the shortcut').toBeTruthy();
  await expect(caps).toHaveText(clip!.includes('+') ? clip!.split('+') : [...clip!]);
});
