/**
 * Git for the app in a browser (PEN-198), in workerd: an engine whose every git call goes to the
 * relay's `/app/git/<notebook>` as the owner, signed in, which runs it on GitHub (faked) with the
 * notebook's token. It opens, edits, pushes and pulls with a Mac on the same notebook; no answer
 * carries a token; a call without the session, from another page, or for a notebook the relay
 * doesn't serve is refused.
 */
import { readTitle } from '@penmoss/model/note';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ARCHIVE_OP,
  ARCHIVE_TYPE,
  ArchiveTransport,
  GitNotebookEngine,
  MemorySecrets,
  MemoryStorage,
  NotebookOps,
  decodeWire,
  encodeWire,
} from '@penmoss/git-notebook';
import { testNotebook, titles } from '@penmoss/git-notebook/testing/notebooks';
import {
  NOTEBOOK_KEY,
  TOKEN,
  ownHeaders,
  relayOver,
  relayTransport,
  signedIn,
} from './browser-support';
import { call } from './support';

let nb: ReturnType<typeof testNotebook>;
let github: Awaited<ReturnType<typeof relayOver>>;

beforeEach(async () => {
  nb = testNotebook({ dir: 'penmoss', branch: 'dev' });
  github = await relayOver(nb);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const KEY = encodeURIComponent(NOTEBOOK_KEY);

describe('git through the relay', () => {
  it('opens, edits, pushes and pulls a notebook a Mac also writes', async () => {
    const mac = await nb.open('Mac', { create: true });
    const fromMac = mac.ops.createNote({ title: 'From the Mac', markdown: 'typed there' });
    for (let i = 0; i < 30; i++) mac.ops.createNote({ title: `Note ${i}`, markdown: `body ${i}` });
    await mac.engine.sync();

    const bodies: string[] = [];
    const session = await signedIn();
    const browser = await GitNotebookEngine.open({
      transport: relayTransport(session, bodies),
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'device', label: 'Chrome on Windows' },
      clock: nb.clock,
      newId: nb.newId,
    });
    await browser.sync();
    const ops = new NotebookOps(browser, nb.clock, nb.newId);
    expect(readTitle(ops.requireNote(fromMac))).toBe('From the Mac');
    // The first read was one tarball, on the relay.
    expect(github.calls.filter((each) => each.includes('/tarball/'))).toHaveLength(1);
    expect(github.calls.length).toBeLessThan(20);

    nb.tick();
    ops.createNote({ title: 'From the browser', markdown: 'typed here' });
    await browser.sync();
    await mac.engine.sync();
    expect(titles(mac)).toContain('From the browser');

    nb.tick();
    mac.ops.createNote({ title: 'Back on the Mac', markdown: 'later' });
    await mac.engine.sync();
    await browser.sync();
    expect(titles({ engine: browser } as unknown as Parameters<typeof titles>[0])).toContain(
      'Back on the Mac',
    );

    // The browser's commit is by the owner, with its writer named.
    const head = nb.remote.branches.get('dev')!;
    const authors = new Set<string>();
    for (let id: string | undefined = head; id; id = nb.remote.commits.get(id)?.parents[0]) {
      const commit = nb.remote.commits.get(id)!;
      if (commit.message.includes('Chrome on Windows')) authors.add(commit.author.email);
    }
    expect([...authors]).toEqual(['77+htxryan@users.noreply.github.com']);
    // No answer ever carried a token.
    for (const body of bodies) {
      expect(body).not.toContain(TOKEN);
      expect(body).not.toContain('ghu_fake');
    }
  });

  it('passes a commit’s tarball on as it comes, for a notebook too big to list', async () => {
    const mac = await nb.open('Mac', { create: true });
    for (let i = 0; i < 30; i++) mac.ops.createNote({ title: `Note ${i}`, markdown: `body ${i}` });
    await mac.engine.sync();
    github.settings.listLimit = 10;

    const session = await signedIn();
    const download = async (commit: string) => {
      const response = await call(`/app/git/${KEY}`, {
        method: 'POST',
        headers: { ...ownHeaders(session), 'content-type': 'application/octet-stream' },
        body: encodeWire({ op: ARCHIVE_OP, args: [commit] }),
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(ARCHIVE_TYPE);
      return response.body!;
    };
    const browser = await GitNotebookEngine.open({
      transport: new ArchiveTransport(relayTransport(session), download, {
        load: () => Promise.resolve(null),
        save: () => Promise.resolve(),
      }),
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'device', label: 'Chrome on Windows' },
      clock: nb.clock,
      newId: nb.newId,
    });
    await browser.sync();
    expect(titles({ engine: browser } as unknown as Parameters<typeof titles>[0])).toHaveLength(30);
    const downloads = () => github.calls.filter((each) => each.includes('/tarball/')).length;
    expect(downloads()).toBe(1);

    nb.tick();
    new NotebookOps(browser, nb.clock, nb.newId).createNote({ title: 'Typed here', markdown: 'x' });
    await browser.sync();
    await mac.engine.sync();
    expect(titles(mac)).toContain('Typed here');
    expect(downloads()).toBe(1);
  });

  it('refuses a call without the session, from another page, or for a notebook not served', async () => {
    const session = await signedIn();
    const body = encodeWire({ op: 'fetch', args: [] });
    const post = (path: string, headers: Record<string, string>) =>
      call(path, { method: 'POST', headers, body });
    const own = ownHeaders(session);

    const signedOut = await post(`/app/git/${KEY}`, { 'sec-fetch-site': 'same-origin' });
    expect(signedOut.status).toBe(401);
    expect(decodeWire(new Uint8Array(await signedOut.arrayBuffer()))).toMatchObject({
      ok: false,
      error: { code: 'signed_out' },
    });
    const elsewhere = await post(`/app/git/${KEY}`, { ...own, 'sec-fetch-site': 'cross-site' });
    expect(elsewhere.status).toBe(403);
    const noToken = await post(`/app/git/${KEY}`, { ...own, 'x-penmoss-csrf': 'x'.repeat(48) });
    expect(noToken.status).toBe(403);
    const other = await post(`/app/git/${encodeURIComponent('ryan/elsewhere#main:')}`, own);
    expect(other.status).toBe(404);
    const unknown = await call(`/app/git/${KEY}`, {
      method: 'POST',
      headers: own,
      body: encodeWire({ op: 'constructor', args: [] }),
    });
    expect(unknown.status).toBe(400);
    expect(github.calls).toEqual([]);

    // A commit's tarball is asked for the same way, and only of a commit.
    const notCommit = await call(`/app/git/${KEY}`, {
      method: 'POST',
      headers: own,
      body: encodeWire({ op: ARCHIVE_OP, args: ['main'] }),
    });
    expect(decodeWire(new Uint8Array(await notCommit.arrayBuffer()))).toMatchObject({
      ok: false,
      error: { message: 'Not a commit id.' },
    });
    expect(github.calls).toEqual([]);

    // A refusal from GitHub comes back as git's own error, with a 200.
    const missing = await call(`/app/git/${KEY}`, {
      method: 'POST',
      headers: own,
      body: encodeWire({ op: 'list', args: ['f'.repeat(40)] }),
    });
    expect(missing.status).toBe(200);
    expect(decodeWire(new Uint8Array(await missing.arrayBuffer()))).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });
});
