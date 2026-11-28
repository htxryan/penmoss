/**
 * Writers for the app in a browser (PEN-199), in workerd: the relay keeps a kept browser's writer
 * across visits, lends a shared computer's sessions writers from a pool (two at once borrow two,
 * ten in a row borrow one), gives them back when a session ends, and forgets a browser that signs
 * out. Its answers never carry a secret's hash in place of a secret, nor a token.
 */
import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GitNotebookEngine,
  MemoryStorage,
  NotebookOps,
  type WriterSecrets,
} from '@penmoss/git-notebook';
import { testNotebook } from '../../../../packages/git-notebook/test/support/notebooks';
import {
  NOTEBOOK_KEY,
  ownHeaders,
  relayOver,
  relaySecrets,
  relayTransport,
  signedIn,
  type PageSession,
} from './browser-support';
import { call } from './support';

let nb: ReturnType<typeof testNotebook>;

beforeEach(async () => {
  nb = testNotebook({ dir: 'penmoss', branch: 'dev' });
  await relayOver(nb);
  const mac = await nb.open('Mac', { create: true });
  await mac.engine.sync();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const BROWSER = 'a1'.repeat(16);

/** One visit: a new, empty store, the relay's writer secrets, one edit, a sync. */
async function visit(
  session: PageSession,
  secrets: WriterSecrets,
  label: string,
): Promise<GitNotebookEngine> {
  nb.tick();
  const engine = await GitNotebookEngine.open({
    transport: relayTransport(session),
    storage: new MemoryStorage(),
    secrets,
    writer: { kind: 'device', label },
    clock: nb.clock,
    newId: nb.newId,
  });
  await engine.sync();
  new NotebookOps(engine, nb.clock, nb.newId).createNote({
    title: `Visit ${(visits += 1)}`,
    markdown: 'typed here',
  });
  await engine.sync();
  return engine;
}

let visits = 0;

const writers = () => nb.files().filter((path) => path.includes('/.penmoss/actors/'));

const signOut = (session: PageSession, browser: string | null = null) =>
  runInDurableObject(env.NOTEBOOK.get(env.NOTEBOOK.idFromName('notebook')), (instance) =>
    (instance as unknown as { signedOut(s: string, b: string | null): Promise<void> }).signedOut(
      session.id,
      browser,
    ),
  );

describe('a kept browser', () => {
  it('keeps one writer per notebook across visits, named for the browser', async () => {
    const session = await signedIn();
    const ids = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const engine = await visit(session, relaySecrets(session, BROWSER), 'Chrome on Windows');
      ids.add(engine.writer!.id);
      expect(engine.writer!.label).toBe('Chrome on Windows');
    }
    expect(ids.size).toBe(1);
    expect(writers()).toHaveLength(2);

    // Signed out, it is forgotten: the next visit is a new writer.
    await signOut(session, BROWSER);
    const after = await visit(session, relaySecrets(session, BROWSER), 'Chrome on Windows');
    expect(ids.has(after.writer!.id)).toBe(false);
  });
});

describe('a shared computer', () => {
  it('borrows one writer for ten visits in a row', async () => {
    const ids = new Set<string>();
    for (let i = 0; i < 10; i++) {
      const session = await signedIn();
      const engine = await visit(session, relaySecrets(session), 'Shared Computer');
      ids.add(engine.writer!.id);
      // The tab closed: its session ended, and its writer is free again.
      await env.OAUTH_KV.delete(`session:${session.id}`);
    }
    expect(ids.size).toBe(1);
    expect(writers()).toHaveLength(2);
  });

  it('lends two sessions at once two writers, and gives one back on sign-out', async () => {
    const first = await signedIn();
    const second = await signedIn();
    const a = await visit(first, relaySecrets(first), 'Shared Computer');
    const b = await visit(second, relaySecrets(second), 'Shared Computer');
    expect(a.writer!.id).not.toBe(b.writer!.id);
    await signOut(first);
    const third = await signedIn();
    const c = await visit(third, relaySecrets(third), 'Shared Computer');
    expect(c.writer!.id).toBe(a.writer!.id);
  });

  it('refuses a call that isn’t one, and a notebook the relay doesn’t serve', async () => {
    const session = await signedIn();
    const post = (body: unknown) =>
      call('/app/writer', {
        method: 'POST',
        headers: { ...ownHeaders(session), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect(
      (await post({ notebook: NOTEBOOK_KEY, call: { action: 'set', secret: 'x' } })).status,
    ).toBe(400);
    expect(
      (await post({ notebook: NOTEBOOK_KEY, browser: 'nope', call: { action: 'get' } })).status,
    ).toBe(400);
    expect((await post({ notebook: 'ryan/other#main:', call: { action: 'get' } })).status).toBe(
      404,
    );
    const signedOut = await call('/app/writer', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ notebook: NOTEBOOK_KEY, call: { action: 'get' } }),
    });
    expect(signedOut.status).toBe(401);
  });
});
