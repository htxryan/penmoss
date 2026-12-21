/**
 * Extension Mac native host & failover e2e (PEN-256 T3):
 * Runs headless Chromium (`channel: 'chromium', headless: true`, never opening a window on Ryan's
 * Mac, W10) with both a simulated Mac native messaging host and a real local HTTP relay:
 * 1. When Mac native host answers `hello`, Options shows "Through This Mac" and panel opens the
 *    Mac notebook's note.
 * 2. When Mac disconnects, the extension fails over automatically to the signed-in relay: Options
 *    updates to "Through Your Relay" and panel syncs the relay notebook's note.
 */
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type BrowserContext } from '@playwright/test';
import * as Y from '@y/y';
import { ulid } from '@penmoss/core/ids';
import {
  decodeWire,
  encodeWire,
  isTransportOp,
  MemoryRemote,
  MemoryTransport,
  placeKey,
  runTransportOp,
  type WriterRecord,
} from '@penmoss/git-notebook';
import { initNote, isoWithOffset } from '@penmoss/model/note';
import { appendMarkdown } from '@penmoss/model/capture';
import { registerNote } from '@penmoss/model/workspace';
import { CHROME_EXTENSION_ID } from '../../src/extension-id';

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = join(here, '../../dist/e2e/chrome');
const CHROME_ORIGIN = `chrome-extension://${CHROME_EXTENSION_ID}`;
const TEST_TOKEN = 'e5'.repeat(24);
const TEST_BROWSER_ID = 'f6'.repeat(16);

function makeNotebookFiles(title: string, body: string, notebookName: string, tsBase: number) {
  const notebookId = ulid(tsBase);
  const noteId = ulid(tsBase + 1000);
  const writerId = ulid(tsBase + 2000);
  const now = new Date('2026-12-14T15:00:00Z');

  const noteDoc = new Y.Doc();
  initNote(noteDoc, { id: noteId, created: isoWithOffset(now), kind: 'note' }, title);
  appendMarkdown(noteDoc, body, true);
  const noteUpdate = Y.encodeStateAsUpdate(noteDoc);
  noteDoc.destroy();

  const wsDoc = new Y.Doc();
  registerNote(wsDoc, { id: noteId, folderId: null });
  const wsUpdate = Y.encodeStateAsUpdate(wsDoc);
  wsDoc.destroy();

  const enc = (t: string) => Buffer.from(t, 'utf8').toString('base64');
  const encBin = (b: Uint8Array) => Buffer.from(b).toString('base64');

  return {
    notebookId,
    files: {
      '.penmoss/notebook.json': enc(
        JSON.stringify({ id: notebookId, name: notebookName, format: 1, renderVersion: 6 }),
      ),
      [`.penmoss/actors/${writerId}.json`]: enc(
        JSON.stringify({ kind: 'device', label: 'Seed', clientIds: [] }),
      ),
      [`.penmoss/workspace/${writerId}.yjs`]: encBin(wsUpdate),
      [`.penmoss/notes/${noteId}/${writerId}.yjs`]: encBin(noteUpdate),
    },
    rawFiles: new Map<string, Uint8Array>([
      [
        '.penmoss/notebook.json',
        new TextEncoder().encode(
          JSON.stringify({ id: notebookId, name: notebookName, format: 1, renderVersion: 6 }),
        ),
      ],
      [
        `.penmoss/actors/${writerId}.json`,
        new TextEncoder().encode(JSON.stringify({ kind: 'device', label: 'Seed', clientIds: [] })),
      ],
      [`.penmoss/workspace/${writerId}.yjs`, wsUpdate],
      [`.penmoss/notes/${noteId}/${writerId}.yjs`, noteUpdate],
    ]),
  };
}

async function startFallbackRelay() {
  const fixture = makeNotebookFiles(
    'Relay Fallback Note',
    'Served by the fallback relay after Mac disconnected.',
    'Relay Fallback',
    1_765_730_000_000,
  );
  const remote = new MemoryRemote();
  const tree = new Map<string, string>();
  for (const [path, bytes] of fixture.rawFiles) {
    tree.set(path, await remote.putBlob(bytes));
  }
  const head = await remote.putCommit(null, tree, 'seed fallback relay');
  remote.branches.set('main', head);

  const transport = new MemoryTransport({ remote, branch: 'main', root: '' });
  const key = placeKey({ repository: 'htxryan/fallback-notes', branch: 'main', root: '' });
  let writerSecret: string | null = null;
  let writerRecord: WriterRecord | null = null;

  const readBody = (req: import('node:http').IncomingMessage) =>
    new Promise<Buffer>((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => resolve(Buffer.concat(chunks)));
    });

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const origin = req.headers.origin;
      const cors: Record<string, string> =
        origin === CHROME_ORIGIN
          ? { 'access-control-allow-origin': CHROME_ORIGIN, vary: 'Origin' }
          : {};
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          ...cors,
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'authorization, content-type',
        });
        res.end();
        return;
      }
      if (req.headers.authorization !== `Bearer ${TEST_TOKEN}` || origin !== CHROME_ORIGIN) {
        res.writeHead(401, { 'content-type': 'application/json', ...cors }).end('{"ok":false}');
        return;
      }
      if (req.method === 'GET' && url.pathname === '/app/notebooks') {
        res.writeHead(200, { 'content-type': 'application/json', ...cors });
        res.end(
          JSON.stringify({
            ok: true,
            value: [
              {
                notebookId: fixture.notebookId,
                name: 'Relay Fallback',
                remote: 'https://github.com/htxryan/fallback-notes.git',
                repository: 'htxryan/fallback-notes',
                branch: 'main',
                dir: '',
                hasToken: true,
              },
            ],
          }),
        );
        return;
      }
      if (req.method === 'POST' && url.pathname === `/app/git/${encodeURIComponent(key)}`) {
        const raw = await readBody(req);
        const decoded = decodeWire(new Uint8Array(raw)) as { op?: unknown; args?: unknown };
        if (!isTransportOp(decoded?.op) || !Array.isArray(decoded.args)) {
          res.writeHead(400, { 'content-type': 'application/octet-stream', ...cors }).end();
          return;
        }
        const value = await runTransportOp(transport, decoded.op, decoded.args);
        res.writeHead(200, { 'content-type': 'application/octet-stream', ...cors });
        res.end(Buffer.from(encodeWire({ ok: true, value })));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/app/writer') {
        const parsed = JSON.parse((await readBody(req)).toString('utf8')) as {
          call?: { action?: string; secret?: string; record?: WriterRecord };
        };
        if (parsed.call?.action === 'set' && parsed.call.secret) writerSecret = parsed.call.secret;
        if (parsed.call?.action === 'keep' && parsed.call.record) writerRecord = parsed.call.record;
        const value =
          parsed.call?.action === 'get'
            ? writerSecret
            : parsed.call?.action === 'resume'
              ? writerRecord
              : null;
        res.writeHead(200, { 'content-type': 'application/json', ...cors });
        res.end(JSON.stringify({ ok: true, value }));
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json', ...cors }).end('{"ok":false}');
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

let context: BrowserContext;
let profileDir: string;

test.beforeEach(async () => {
  profileDir = mkdtempSync(join(tmpdir(), 'penmoss-ext-native-e2e-'));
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

test('prefers Mac native host and automatically fails over to the relay on disconnect', async () => {
  const relay = await startFallbackRelay();
  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15_000 });
    const extensionId = new URL(worker.url()).host;

    const optionsPage = await context.newPage();
    await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(optionsPage.getByTestId('extension-options')).toBeVisible({ timeout: 15_000 });

    const macFixture = makeNotebookFiles(
      'Mac Native Note',
      'Served directly through Penmoss on this Mac.',
      'Mac Notebook',
      1_765_740_000_000,
    );

    // Configure BOTH relay fallback AND Mac native host -> Mac must win!
    await optionsPage.evaluate(
      async ({ auth, macNotebook, files }) => {
        const g = globalThis as unknown as {
          chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
        };
        await g.chrome.runtime.sendMessage({ type: 'penmoss:relay:setAuth', auth });
        await g.chrome.runtime.sendMessage({
          type: 'penmoss:test:native',
          action: 'seed',
          version: '0.9.5',
          appRunning: true,
          notebook: macNotebook,
          files,
        });
      },
      {
        auth: {
          relayUrl: relay.origin,
          token: TEST_TOKEN,
          login: 'htxryan',
          tokenId: 'tok-fallback',
          browserId: TEST_BROWSER_ID,
        },
        macNotebook: {
          localId: 'mac-nb-1',
          notebookId: macFixture.notebookId,
          name: 'Mac Notebook',
          create: false,
          remote: 'https://github.com/htxryan/mac-notes.git',
          repository: 'github.com/htxryan/mac-notes',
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
        files: macFixture.files,
      },
    );

    await optionsPage.reload();
    await expect(optionsPage.getByTestId('extension-status-label')).toHaveText('Through This Mac');
    await expect(optionsPage.getByTestId('extension-connection-row')).toContainText(
      'Penmoss 0.9.5',
    );

    const macPanel = await context.newPage();
    await macPanel.goto(`chrome-extension://${extensionId}/panel.html`);
    await expect(macPanel.getByTestId('extension-panel-status')).toContainText('Through This Mac', {
      timeout: 20_000,
    });
    await macPanel.getByTestId('extension-choose-note').click();
    await expect(macPanel.getByText('Mac Native Note').first()).toBeVisible({ timeout: 20_000 });
    await macPanel.getByText('Mac Native Note').first().click();
    await expect(macPanel.getByText('Served directly through Penmoss on this Mac.')).toBeVisible({
      timeout: 15_000,
    });

    // Disconnect Mac native host -> automatic failover to Relay!
    await optionsPage.evaluate(async () => {
      const g = globalThis as unknown as {
        chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
      };
      await g.chrome.runtime.sendMessage({ type: 'penmoss:test:native', action: 'disconnect' });
    });

    await expect(optionsPage.getByTestId('extension-status-label')).toHaveText(
      'Through Your Relay',
      {
        timeout: 15_000,
      },
    );

    const relayPanel = await context.newPage();
    await relayPanel.goto(`chrome-extension://${extensionId}/panel.html`);
    await expect(relayPanel.getByTestId('extension-panel-status')).toContainText(
      'Through Your Relay',
      { timeout: 20_000 },
    );
    await relayPanel.getByTestId('extension-choose-note').click();
    await expect(relayPanel.getByText('Relay Fallback Note').first()).toBeVisible({
      timeout: 20_000,
    });
    await relayPanel.getByText('Relay Fallback Note').first().click();
    await expect(
      relayPanel.getByText('Served by the fallback relay after Mac disconnected.'),
    ).toBeVisible({ timeout: 15_000 });
  } finally {
    await relay.close();
  }
});
