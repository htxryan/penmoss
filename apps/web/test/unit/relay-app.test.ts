// @vitest-environment happy-dom
/**
 * The app in a browser at a relay's `/app` (PEN-201): the app's own GitSource over the relay's
 * bridge (`appDesktop`), whose calls reach the relay's real handlers for git (BrowserGit, A1708)
 * and writers (BrowserWriters, A1709), on GitHub faked over a notebook a Mac also writes. It
 * opens the Mac's notes, pushes an edit the Mac then reads, names its writer for the browser,
 * and keeps that writer across visits that keep nothing in the page.
 */
import { readTitle } from '@penmoss/model/note';
import { ARCHIVE_TYPE } from '@penmoss/git-notebook';
import { memoryEngineKv } from '@penmoss/git-notebook/host';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeGitHub } from '@penmoss/git-notebook/testing/fake-github';
import { testNotebook } from '@penmoss/git-notebook/testing/notebooks';
import { BrowserGit } from '../../../relay/src/browser-git';
import { BrowserWriters, writerCall, type Borrower } from '../../../relay/src/browser-writers';
import { MemoryBlobs } from '../../../relay/src/storage';
import { appDesktop, notebookKey } from '../../src/relay/app-bridge';
import type { RelayNotebook } from '../../src/relay/bridge';
import { browserLabel } from '@penmoss/core/browser-label';
import { GitSource } from '../../src/sources/git-source';
import { directory } from './support/directory';
import { connection, memoryNotes } from './support/memory-notes';

const TOKEN = 'github_pat_quanta0042';
const BROWSER = 'a1'.repeat(16);
const CHROME_ON_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const stops: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/** The relay, in this process: its git and writers, and its list of one notebook. */
function relayOver(nb: ReturnType<typeof testNotebook>) {
  const github = fakeGitHub(nb.remote, { repository: 'quanta/scratch', token: TOKEN });
  const place = { repository: 'quanta/scratch', branch: 'dev', root: 'penmoss/', token: TOKEN };
  const git = new BrowserGit({
    api: 'https://api.github.test',
    notebooks: () => [place],
    app: () => null,
    author: () => Promise.resolve({ name: 'Ryan', email: '77+htxryan@users.noreply.github.com' }),
    fetch: (input, init) => github.fetch(input, init),
    clock: nb.clock,
  });
  const writers = new BrowserWriters(new MemoryBlobs(), () => Promise.resolve(true));
  const listed: RelayNotebook = {
    notebookId: 'quanta/scratch#dev:penmoss/',
    name: 'Scratch',
    remote: 'https://github.com/quanta/scratch.git',
    repository: 'github.com/quanta/scratch',
    branch: 'dev',
    dir: 'penmoss',
    hasToken: true,
    syncedAt: null,
    problem: null,
  };
  const bodies: string[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // The bridge calls relative paths, with a string body or bytes.
    const path = input as string;
    const body = init?.body;
    if (path.startsWith('/app/git/')) {
      const answer = await git.call(
        decodeURIComponent(path.slice('/app/git/'.length)),
        body as Uint8Array,
      );
      if ('archive' in answer) {
        return new Response(answer.archive, { headers: { 'content-type': ARCHIVE_TYPE } });
      }
      bodies.push(new TextDecoder().decode(answer.body));
      return new Response(answer.body, { status: answer.status });
    }
    if (path === '/app/writer') {
      const asked = JSON.parse(body as string) as {
        notebook: string;
        browser: string | null;
        call: unknown;
      };
      const who: Borrower = asked.browser
        ? { kind: 'kept', browser: asked.browser }
        : { kind: 'shared', session: 'session-1' };
      return Response.json(await writers.call(asked.notebook, who, writerCall(asked.call)!));
    }
    if (path === '/notebooks/add/call') {
      const { name } = JSON.parse(body as string) as { name: string };
      return Response.json({ ok: true, value: name === 'list' ? [listed] : null });
    }
    return new Response('Not Found', { status: 404 });
  };
  return { fetch, bodies, github };
}

/** One visit: the relay's bridge, and a GitSource with a store and engine of its own. */
async function visit(
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  kv = memoryEngineKv(),
) {
  const desktop = appDesktop({
    session: {
      login: 'htxryan',
      csrf: 'c'.repeat(48),
      mode: 'kept',
      relay: '',
      version: 'test',
      app: null,
    },
    browser: BROWSER,
    fetch,
    userAgent: CHROME_ON_WINDOWS,
  });
  const git = desktop.git!;
  const [info] = await git.list();
  const store = connection(memoryNotes());
  const source = new GitSource(info!, {
    git,
    ...(desktop.gitManage ? { manage: desktop.gitManage } : {}),
    directory,
    canHost: true,
    notices: false,
    // One tab: the lock is its own at once.
    locks: { request: (_name, _options, callback) => callback(null) },
    channel: null,
    openStore: () => Promise.resolve(store),
    engineKv: () => Promise.resolve(kv),
    log: (message, error) => console.warn(`[browser] ${message}`, error ?? ''),
  });
  stops.push(() => source.stop());
  source.start();
  await vi.waitFor(() => expect(source.feed.status.phase).toBe('synced'), { timeout: 20_000 });
  return { source, info: info! };
}

describe('the app in a browser, over the relay', () => {
  it('opens a Mac’s notebook, pushes an edit back, and keeps its writer across visits', async () => {
    const nb = testNotebook({ dir: 'penmoss', branch: 'dev' });
    const mac = await nb.open('Mac', { create: true });
    const fromMac = mac.ops.createNote({ title: 'From the Mac', markdown: 'typed there' });
    await mac.engine.sync();
    const relay = relayOver(nb);

    const first = await visit(relay.fetch);
    expect(first.info.localId).toBe('quanta/scratch#dev:penmoss/');
    await vi.waitFor(() =>
      expect(first.source.notes.list().map((entry) => entry.id)).toContain(fromMac),
    );

    nb.tick();
    const id = first.source.notes.create(new Date(), { title: 'From the browser' });
    first.source.workspace.registerNote(id, null);
    await first.source.notes.settled(id);
    await first.source.notes.saveAll();
    await vi.waitFor(
      async () => {
        first.source.syncNow();
        await mac.engine.sync();
        expect(mac.engine.replica.note(id) && readTitle(mac.engine.replica.note(id)!)).toBe(
          'From the browser',
        );
      },
      { timeout: 20_000, interval: 300 },
    );
    const actors = () => nb.files().filter((path) => path.includes('/.penmoss/actors/'));
    expect(actors()).toHaveLength(2);
    const writerFile = actors().find((path) => !path.includes(mac.engine.writer!.id))!;
    const head = nb.head()!;
    const blob = nb.remote.commits.get(head)!.tree.get(writerFile)!;
    expect(new TextDecoder().decode(nb.remote.blobs.get(blob))).toContain('Chrome on Windows');
    first.source.stop();

    // A second visit keeps nothing of the first in the page, and is the same writer.
    nb.tick();
    const second = await visit(relay.fetch);
    const again = second.source.notes.create(new Date(), { title: 'Second visit' });
    second.source.workspace.registerNote(again, null);
    await second.source.notes.settled(again);
    await second.source.notes.saveAll();
    await vi.waitFor(
      async () => {
        second.source.syncNow();
        await mac.engine.sync();
        expect(mac.engine.replica.note(again)).toBeTruthy();
      },
      { timeout: 20_000, interval: 300 },
    );
    expect(actors()).toHaveLength(2);
    // No answer to the page carried the notebook's token.
    for (const body of relay.bodies) expect(body).not.toContain(TOKEN);
  });
});

describe('a notebook too big for GitHub to list (A2016)', () => {
  it('opens from one download, and later syncs ask only what changed', async () => {
    const nb = testNotebook({ dir: 'penmoss', branch: 'dev' });
    const mac = await nb.open('Mac', { create: true });
    for (let i = 0; i < 40; i++) mac.ops.createNote({ title: `Note ${i}`, markdown: `body ${i}` });
    await mac.engine.sync();
    const relay = relayOver(nb);
    relay.github.settings.listLimit = 10;
    const kv = memoryEngineKv();
    const { source } = await visit(relay.fetch, kv);
    await vi.waitFor(() => expect(source.notes.list()).toHaveLength(40));
    const downloads = () => relay.github.calls.filter((each) => each.includes('/tarball/')).length;
    expect(downloads()).toBe(1);

    nb.tick();
    const later = mac.ops.createNote({ title: 'Later, on the Mac', markdown: 'typed there' });
    await mac.engine.sync();
    await vi.waitFor(
      () => {
        source.syncNow();
        expect(source.notes.list().map((entry) => entry.id)).toContain(later);
      },
      { timeout: 20_000, interval: 300 },
    );
    expect(downloads()).toBe(1);
  });
});

describe('the writer’s label', () => {
  it('names the browser and its system', () => {
    expect(browserLabel(CHROME_ON_WINDOWS)).toBe('Chrome on Windows');
    expect(
      browserLabel(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      ),
    ).toBe('Safari on iPhone');
    expect(
      browserLabel(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
        5,
      ),
    ).toBe('Safari on iPad');
    expect(
      browserLabel('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'),
    ).toBe('Firefox on Linux');
    expect(
      browserLabel(
        'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      ),
    ).toBe('Chrome on Android');
    expect(
      browserLabel(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      ),
    ).toBe('Edge on Windows');
    expect(browserLabel('curl/8')).toBe('Browser');
  });

  it('keys a notebook as the relay does', () => {
    expect(notebookKey({ repository: 'github.com/ryan/notes', branch: 'main', dir: '' })).toBe(
      'ryan/notes#main:',
    );
  });
});
