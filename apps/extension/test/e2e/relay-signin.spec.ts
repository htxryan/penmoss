/**
 * Extension Relay sign-in & sync e2e (PEN-255 T2):
 * Starts a local HTTP relay implementing strict extension-origin CORS + Bearer auth
 * (`/app/notebooks`, `/app/git/*`, `/app/writer`, `/app/analytics`, `/app/sign-out`), loads the
 * real unpacked Chrome MV3 extension in headless Chromium (`channel: 'chromium', headless: true`,
 * never opening a window on Ryan's Mac, W10), signs into the local relay, verifies Options UI +
 * UI audit, opens `panel.html` and loads a real note over Bearer auth, then signs out through
 * the Options confirmation dialog and confirms the relay received `/app/sign-out`.
 */
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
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
const TEST_TOKEN = 'c0'.repeat(24);
const TEST_BROWSER_ID = 'd1'.repeat(16);

async function startLocalRelay() {
  const notebookId = ulid(1_765_710_000_000);
  const noteId = ulid(1_765_710_001_000);
  const writerId = ulid(1_765_710_002_000);
  const now = new Date('2026-12-14T14:00:00Z');

  const noteDoc = new Y.Doc();
  initNote(noteDoc, { id: noteId, created: isoWithOffset(now), kind: 'note' }, 'Relay Synced Note');
  appendMarkdown(noteDoc, 'Synced directly from the local Penmoss relay over Bearer auth.', true);
  const noteUpdate = Y.encodeStateAsUpdate(noteDoc);
  noteDoc.destroy();

  const wsDoc = new Y.Doc();
  registerNote(wsDoc, { id: noteId, folderId: null });
  const wsUpdate = Y.encodeStateAsUpdate(wsDoc);
  wsDoc.destroy();

  const remote = new MemoryRemote();
  const tree = new Map<string, string>();
  tree.set(
    '.penmoss/notebook.json',
    await remote.putBlob(
      new TextEncoder().encode(
        JSON.stringify({ id: notebookId, name: 'Relay Notebook', format: 1, renderVersion: 6 }),
      ),
    ),
  );
  tree.set(
    `.penmoss/actors/${writerId}.json`,
    await remote.putBlob(
      new TextEncoder().encode(
        JSON.stringify({ kind: 'device', label: 'Relay Seed', clientIds: [] }),
      ),
    ),
  );
  tree.set(`.penmoss/workspace/${writerId}.yjs`, await remote.putBlob(wsUpdate));
  tree.set(`.penmoss/notes/${noteId}/${writerId}.yjs`, await remote.putBlob(noteUpdate));
  const head = await remote.putCommit(null, tree, 'seed relay notebook');
  remote.branches.set('main', head);

  const transport = new MemoryTransport({ remote, branch: 'main', root: '' });
  const key = placeKey({ repository: 'htxryan/relay-notes', branch: 'main', root: '' });
  let writerSecret: string | null = null;
  let writerRecord: WriterRecord | null = null;
  let signedOutCount = 0;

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
        if (origin !== CHROME_ORIGIN) {
          res.writeHead(403).end();
          return;
        }
        res.writeHead(204, {
          ...cors,
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'authorization, content-type',
        });
        res.end();
        return;
      }

      if (req.headers.authorization !== `Bearer ${TEST_TOKEN}` || origin !== CHROME_ORIGIN) {
        res.writeHead(401, { 'content-type': 'application/json', ...cors });
        res.end(JSON.stringify({ ok: false, error: { code: 'signed_out', message: 'Sign in.' } }));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/app/notebooks') {
        res.writeHead(200, { 'content-type': 'application/json', ...cors });
        res.end(
          JSON.stringify({
            ok: true,
            value: [
              {
                notebookId,
                name: 'Relay Notebook',
                remote: 'https://github.com/htxryan/relay-notes.git',
                repository: 'htxryan/relay-notes',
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
          res.writeHead(400, { 'content-type': 'application/octet-stream', ...cors });
          res.end(
            Buffer.from(encodeWire({ ok: false, error: { code: 'invalid', message: 'bad' } })),
          );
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

      if (req.method === 'POST' && url.pathname === '/app/sign-out') {
        signedOutCount += 1;
        res.writeHead(200, { 'content-type': 'application/json', ...cors });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      res.writeHead(404, { 'content-type': 'application/json', ...cors });
      res.end(JSON.stringify({ ok: false }));
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    origin: `http://127.0.0.1:${port}`,
    get signedOutCount() {
      return signedOutCount;
    },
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
  profileDir = mkdtempSync(join(tmpdir(), 'penmoss-ext-relay-e2e-'));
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

test('signs into a local relay, opens a notebook over Bearer auth, and signs out cleanly', async () => {
  const relay = await startLocalRelay();
  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15_000 });
    const extensionId = new URL(worker.url()).host;
    expect(extensionId).toBe(CHROME_EXTENSION_ID);

    const errors: string[] = [];
    const optionsPage = await context.newPage();
    optionsPage.on('pageerror', (err) => errors.push(err.message));

    await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(optionsPage.getByTestId('extension-relay-url')).toBeVisible({ timeout: 15_000 });

    // Store the relay session as launchWebAuthFlow does, then reload Options to verify UI + audit.
    await optionsPage.evaluate(
      async (auth) => {
        const g = globalThis as unknown as {
          chrome: { runtime: { sendMessage(msg: unknown): Promise<unknown> } };
        };
        await g.chrome.runtime.sendMessage({ type: 'penmoss:relay:setAuth', auth });
      },
      {
        relayUrl: relay.origin,
        token: TEST_TOKEN,
        login: 'htxryan',
        tokenId: 'tok-local',
        browserId: TEST_BROWSER_ID,
      },
    );

    await optionsPage.reload();
    await expect(optionsPage.getByTestId('extension-status-label')).toHaveText(
      'Through Your Relay',
    );
    await expect(optionsPage.getByTestId('extension-relay-signed-in')).toContainText(
      'Signed in as htxryan',
    );

    const uiAudit = createRequire(import.meta.url)(
      join(here, '../../../../scripts/ui-audit.cjs'),
    ) as {
      audit(page: typeof optionsPage): Promise<{ readonly findings: readonly unknown[] }>;
    };
    const audit = await uiAudit.audit(optionsPage);
    expect(audit.findings).toEqual([]);

    // Open panel.html and confirm the notebook and note sync from the local relay over Bearer auth.
    const panelPage = await context.newPage();
    panelPage.on('pageerror', (err) => errors.push(err.message));
    await panelPage.goto(`chrome-extension://${extensionId}/panel.html`);

    await expect(panelPage.getByTestId('extension-panel-status')).toContainText(
      'Through Your Relay',
      { timeout: 20_000 },
    );
    await panelPage.getByTestId('extension-choose-note').click();
    await expect(panelPage.getByText('Relay Synced Note').first()).toBeVisible({ timeout: 20_000 });
    await panelPage.getByText('Relay Synced Note').first().click();
    await expect(
      panelPage.getByText('Synced directly from the local Penmoss relay over Bearer auth.'),
    ).toBeVisible({ timeout: 15_000 });

    // Sign out through Options' confirmation dialog and verify server revocation.
    await optionsPage.getByTestId('extension-relay-sign-out').click();
    await expect(optionsPage.getByTestId('extension-relay-sign-out-confirm')).toBeVisible();
    await optionsPage
      .getByTestId('extension-relay-sign-out-confirm')
      .getByRole('button', { name: 'Sign Out' })
      .click();

    await expect(optionsPage.getByTestId('extension-status-label')).toHaveText('Not Connected');
    await expect(optionsPage.getByTestId('extension-relay-url')).toBeVisible();
    expect(relay.signedOutCount).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await relay.close();
  }
});
