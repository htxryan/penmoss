/**
 * The GitHub transport (T55, D48) against a fake GitHub API over a `MemoryRemote`: the same rules
 * the system-git transport keeps (commit on the head, push fast-forward only, a rejected push and
 * a rebuild, a new branch, nothing outside the notebook's directory), and the engine end to end,
 * with a relay over GitHub and a Mac over git writing the same notebook and converging.
 */
import { readTitle } from '@penmoss/model/note';
import { describe, expect, it } from 'vitest';
import {
  GitNotebookEngine,
  GitTransportError,
  MemoryRemote,
  MemorySecrets,
  MemoryStorage,
  NotebookOps,
} from '../src';
import { COMPARE_FILE_LIMIT, GitHubTransport, TARBALL_AT, limitWords } from '../src/github';
import { FAKE_API, FAKE_REPO, FAKE_TOKEN, fakeGitHub } from './support/fake-github';
import { NOTEBOOK_ID, testNotebook, titles } from './support/notebooks';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const bytes = (text: string) => encoder.encode(text);

function github(
  remote: MemoryRemote,
  options: { root?: string; branch?: string; compareLimit?: number } = {},
) {
  const fake = fakeGitHub(remote, {
    ...(options.compareLimit !== undefined ? { compareLimit: options.compareLimit } : {}),
  });
  let time = Date.UTC(2026, 10, 4, 9, 0, 0);
  const transport = new GitHubTransport({
    repository: FAKE_REPO,
    branch: options.branch ?? 'main',
    root: options.root ?? '',
    token: () => Promise.resolve(FAKE_TOKEN),
    author: { name: 'Penmoss relay', email: 'relay@penmoss.invalid' },
    api: FAKE_API,
    fetch: fake.fetch,
    clock: () => (time += 1000),
  });
  return { fake, transport };
}

describe('GitHubTransport', () => {
  it('commits on the head, pushes fast-forward only, and rebuilds after a rejected push', async () => {
    const remote = new MemoryRemote();
    await remote.commitAs('main', { 'README.md': '# Notes\n' });
    const { transport: a } = github(remote);
    const head = await a.fetch();
    expect(head).toBe(remote.branches.get('main'));
    expect(await a.list(head!)).toEqual(new Map([['README.md', expect.any(String) as string]]));

    const commit = await a.commit(head, new Map([['a.md', bytes('a\n')]]), 'add a');
    expect(commit).not.toBeNull();
    // The same bytes again change nothing.
    expect(await a.push(commit!)).toBe('pushed');
    expect(await a.commit(commit, new Map([['a.md', bytes('a\n')]]), 'same')).toBeNull();

    // Someone else pushes: a commit on the old head is refused, one on the new head lands.
    await remote.commitAs('main', { 'README.md': '# Notes 2\n' });
    const stale = await a.commit(commit, new Map([['b.md', bytes('b\n')]]), 'b');
    expect(await a.push(stale!)).toBe('rejected');
    const next = await a.fetch();
    const rebuilt = await a.commit(next, new Map([['b.md', bytes('b\n')]]), 'b');
    expect(await a.push(rebuilt!)).toBe('pushed');
    const files = await a.list(rebuilt!);
    expect([...files.keys()].sort()).toEqual(['README.md', 'a.md', 'b.md']);
    expect(decoder.decode((await a.read(rebuilt!, ['README.md'])).get('README.md'))).toBe(
      '# Notes 2\n',
    );
    // Deleting a path removes it; deleting one that is not there is ignored.
    const removed = await a.commit(
      rebuilt,
      new Map([
        ['a.md', null],
        ['never.md', null],
      ]),
      'remove a',
    );
    expect([...(await a.list(removed!)).keys()].sort()).toEqual(['README.md', 'b.md']);
  });

  it('starts a notebook on an empty repository and on a new branch', async () => {
    const remote = new MemoryRemote();
    const { transport: a } = github(remote);
    expect(await a.fetch()).toBeNull();
    const first = await a.commit(null, new Map([['x.md', bytes('x')]]), 'first');
    expect(await a.push(first!)).toBe('pushed');
    expect(remote.branches.get('main')).toBe(first);

    const { transport: b } = github(remote, { branch: 'notes' });
    expect(await b.fetch()).toBeNull();
    const own = await b.commit(null, new Map([['y.md', bytes('y')]]), 'own');
    expect(await b.push(own!)).toBe('pushed');
    // A second writer racing for the same new branch is rejected, not an error.
    const { transport: c } = github(remote, { branch: 'notes' });
    const late = await c.commit(null, new Map([['z.md', bytes('z')]]), 'late');
    expect(await c.push(late!)).toBe('rejected');
  });

  it('keeps to its directory: lists, changes and writes only under it', async () => {
    const remote = new MemoryRemote();
    await remote.commitAs('main', { 'README.md': '# Code\n', 'docs/notes/a.md': 'a' });
    const { transport: a } = github(remote, { root: 'docs/notes/' });
    const head = await a.fetch();
    expect([...(await a.list(head!)).keys()]).toEqual(['docs/notes/a.md']);
    await expect(a.commit(head, new Map([['README.md', bytes('x')]]), 'x')).rejects.toThrow(
      GitTransportError,
    );
    await expect(
      a.commit(head, new Map([['docs/notes/../../x.md', bytes('x')]]), 'x'),
    ).rejects.toThrow(/outside/);
    await remote.commitAs('main', { 'README.md': '# Code 2\n', 'docs/notes/b.md': 'b' });
    const next = await a.fetch();
    expect(await a.changed(head!, next!)).toEqual(['docs/notes/b.md']);
    expect(await a.sizes(next!, ['docs/notes/b.md', 'README.md'])).toEqual(
      new Map([['docs/notes/b.md', 1]]),
    );
  });

  it('answers null for changes it cannot be sure of', async () => {
    const remote = new MemoryRemote();
    await remote.commitAs('main', { 'a.md': 'a' });
    const { transport: a } = github(remote, { compareLimit: COMPARE_FILE_LIMIT });
    const from = (await a.fetch())!;
    const files: Record<string, string> = {};
    for (let i = 0; i < COMPARE_FILE_LIMIT + 5; i++) files[`n${i}.md`] = String(i);
    await remote.commitAs('main', files);
    const to = (await a.fetch())!;
    // GitHub cut the list at its cap: the engine must compare the trees itself.
    expect(await a.changed(from, to)).toBeNull();
    // An unknown commit, and two commits off one line, are null too.
    expect(await a.changed('0'.repeat(40), to)).toBeNull();
    expect(await a.changed(to, from)).toBeNull();
  });

  it('reads the log and old files for History', async () => {
    const remote = new MemoryRemote();
    const { transport: a } = github(remote, { root: 'n/' });
    const one = await a.commit(null, new Map([['n/a.md', bytes('one')]]), 'one');
    await a.push(one!);
    const two = await a.commit(one, new Map([['n/a.md', bytes('two')]]), 'two');
    await a.push(two!);
    await remote.commitAs('main', { 'README.md': 'outside' });
    const log = await a.log();
    expect(log.map((c) => c.message)).toEqual(['two', 'one']);
    expect(log[0]).toMatchObject({ id: two, parents: [one], author: { name: 'Penmoss relay' } });
    expect((await a.log({ paths: ['n/a.md'], limit: 1 })).map((c) => c.message)).toEqual(['two']);
    // An old commit reads as History reads it on GitHub, which has no readDir (at-commit.ts).
    expect([...(await a.list(one!)).keys()]).toEqual(['n/a.md']);
    const old = await a.read(one!, ['n/a.md', 'n/missing.md']);
    expect(decoder.decode(old.get('n/a.md'))).toBe('one');
    expect(old.has('n/missing.md')).toBe(false);
  });

  it('maps GitHub refusals to typed errors', async () => {
    const remote = new MemoryRemote();
    await remote.commitAs('main', { 'a.md': 'a' });
    const { transport: a, fake } = github(remote);
    const head = await a.fetch();
    const commit = await a.commit(head, new Map([['b.md', bytes('b')]]), 'b');
    remote.refuse = { code: 'protected', message: 'protected' };
    await expect(a.push(commit!)).rejects.toMatchObject({ code: 'protected' });
    remote.refuse = null;
    fake.settings.token = 'rotated';
    await expect(a.fetch()).rejects.toMatchObject({ code: 'auth' });
    fake.settings.token = FAKE_TOKEN;
    // A repository the token cannot see is `not_found`.
    const missing = new GitHubTransport({
      repository: 'ryan/other',
      branch: 'main',
      root: '',
      token: () => Promise.resolve(FAKE_TOKEN),
      author: { name: 'x', email: 'x@example.invalid' },
      api: FAKE_API,
      fetch: fakeGitHub(remote).fetch,
    });
    await expect(missing.fetch()).rejects.toMatchObject({ code: 'not_found' });
  });

  it('makes a blob again when GitHub fails it, and says which file it never took', async () => {
    const remote = new MemoryRemote();
    await remote.commitAs('main', { 'a.md': 'a' });
    const fake = fakeGitHub(remote);
    /** How many of the next blob writes GitHub fails, with its HTML error page. */
    let failing = 0;
    const calls: string[] = [];
    const transport = new GitHubTransport({
      repository: FAKE_REPO,
      branch: 'main',
      root: '',
      token: () => Promise.resolve(FAKE_TOKEN),
      author: { name: 'Penmoss relay', email: 'relay@penmoss.invalid' },
      api: FAKE_API,
      retryMs: [0, 0],
      fetch: (input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const call = `${init?.method ?? 'GET'} ${new URL(url).pathname.replace(/^.*\/git\//, '/git/')}`;
        calls.push(call);
        if (call === 'POST /git/blobs' && failing > 0) {
          failing--;
          return Promise.resolve(
            new Response('<!DOCTYPE html><title>Unicorn!</title>', {
              status: 500,
              headers: { 'content-type': 'text/html' },
            }),
          );
        }
        if (call.startsWith('PATCH /git/refs') && failing < 0) {
          failing++;
          return Promise.resolve(new Response('{"message":"Server Error"}', { status: 502 }));
        }
        return fake.fetch(input, init);
      },
    });
    const head = await transport.fetch();
    // Twice in a row: the third try takes it, and the commit and push go on.
    failing = 2;
    const commit = await transport.commit(head, new Map([['b.md', bytes('b')]]), 'b');
    expect(calls.filter((each) => each === 'POST /git/blobs')).toHaveLength(3);
    expect(await transport.push(commit!)).toBe('pushed');
    // Every time: the error names the call and the file, never GitHub's page.
    failing = 3;
    const error = await transport
      .commit(commit, new Map([['c.md', bytes('c')]]), 'c')
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(GitTransportError);
    expect(error).toMatchObject({
      code: 'network',
      message: 'GitHub answered 500 to POST /git/blobs. (c.md)',
    });
    // A ref update is never made twice: the next sync tries it.
    const again = await transport.commit(commit, new Map([['c.md', bytes('c')]]), 'c');
    failing = -1;
    calls.length = 0;
    await expect(transport.push(again!)).rejects.toMatchObject({
      code: 'network',
      message: 'GitHub answered 502 to PATCH /git/refs/heads/main: Server Error',
    });
    expect(calls.filter((each) => each.startsWith('PATCH'))).toHaveLength(1);
  });
});

describe('a repository of too many files for GitHub to list (A2016)', () => {
  it('says so, and still reads and commits by path', async () => {
    const remote = new MemoryRemote();
    await remote.commitAs('main', { 'notes/a.md': 'a\n', 'notes/b.md': 'b\n', 'code.ts': 'x' });
    const { transport: a, fake } = github(remote, { root: 'notes/' });
    fake.settings.listLimit = 1;
    const head = (await a.fetch())!;
    await expect(a.list(head)).rejects.toMatchObject({ code: 'unlisted' });
    await expect(a.list(head)).rejects.toMatchObject({ code: 'unlisted' });
    // Asked once.
    expect(fake.calls.filter((call) => call.includes('/git/trees/'))).toHaveLength(1);

    const read = await a.read(head, ['notes/a.md', 'notes/none.md', 'code.ts']);
    expect([...read].map(([path, file]) => [path, decoder.decode(file)])).toEqual([
      ['notes/a.md', 'a\n'],
    ]);

    const commit = await a.commit(
      head,
      new Map([
        ['notes/b.md', null],
        ['notes/never.md', null],
        ['notes/c.md', bytes('c\n')],
      ]),
      'change',
    );
    expect(await a.push(commit!)).toBe('pushed');
    expect([...remote.commits.get(commit!)!.tree.keys()].sort()).toEqual([
      'code.ts',
      'notes/a.md',
      'notes/c.md',
    ]);
    expect([...(await a.changedFiles(head, commit!))!].sort()).toEqual([
      ['notes/b.md', null],
      ['notes/c.md', expect.any(String)],
    ]);
  });
});

describe('a first sync from one tarball (PEN-196)', () => {
  async function many(count: number, root = '') {
    const remote = new MemoryRemote();
    const files: Record<string, string> = { 'README.md': '# Code\n' };
    for (let i = 0; i < count; i++) files[`${root}n${i}.md`] = `note ${i}\n`;
    await remote.commitAs('main', files);
    return remote;
  }

  it('reads many files in one call, each checked against its blob', async () => {
    const remote = await many(200, 'docs/notes/');
    const { transport: a, fake } = github(remote, { root: 'docs/notes/' });
    const head = (await a.fetch())!;
    const paths = [...(await a.list(head)).keys()];
    const read = await a.read(head, paths);
    expect(read.size).toBe(200);
    expect(decoder.decode(read.get('docs/notes/n7.md'))).toBe('note 7\n');
    expect(a.stats).toMatchObject({ tarballs: 1, blobReads: 0 });
    expect(fake.calls.filter((call) => call.includes('/tarball/'))).toHaveLength(1);
    // The reads that follow are held: no call at all.
    const before = a.stats.requests;
    await a.read(head, paths.slice(0, 50));
    expect(a.stats.requests).toBe(before);
  });

  it('reads a few files one by one, as before', async () => {
    const remote = await many(TARBALL_AT - 1);
    const { transport: a } = github(remote);
    const head = (await a.fetch())!;
    const paths = [...(await a.list(head)).keys()].filter((path) => path !== 'README.md');
    await a.read(head, paths);
    expect(a.stats).toMatchObject({ tarballs: 0, blobReads: TARBALL_AT - 1 });
  });

  it('reads one by one what the tarball changed or GitHub would not give', async () => {
    const remote = await many(60);
    const { transport: a, fake } = github(remote);
    fake.settings.tamper = (path, bytes) => (path === 'n3.md' ? encoder.encode('filtered') : bytes);
    const head = (await a.fetch())!;
    const paths = [...(await a.list(head)).keys()];
    const read = await a.read(head, paths);
    expect(decoder.decode(read.get('n3.md'))).toBe('note 3\n');
    expect(a.stats).toMatchObject({ tarballs: 1, blobReads: 1 });

    const { transport: b, fake: refusing } = github(remote);
    refusing.settings.tarball = false;
    const at = (await b.fetch())!;
    expect((await b.read(at, paths)).size).toBe(61);
    expect(b.stats).toMatchObject({ tarballs: 0, blobReads: 61 });
    // Tried once for a commit, never again.
    await b.read(at, paths);
    expect(refusing.calls.filter((call) => call.includes('/tarball/'))).toHaveLength(1);
  });

  it('says when a used-up rate limit resets', async () => {
    const remote = await many(30);
    const { transport: a, fake } = github(remote);
    const head = (await a.fetch())!;
    const paths = [...(await a.list(head)).keys()];
    fake.settings.limitedUntil = Math.floor(Date.UTC(2026, 10, 4, 9, 23, 0) / 1000);
    await expect(a.read(head, paths)).rejects.toMatchObject({
      code: 'network',
      message:
        "GitHub's limit on this relay's requests is used up for now. It resets in 23 minutes.",
    });
    expect(limitWords(0, 0)).toBe(
      "GitHub's limit on this relay's requests is used up for now. Try again in a few minutes.",
    );
    expect(limitWords(60, 30_000)).toMatch(/resets in a minute\.$/);
  });

  it('opens a notebook of 300 notes in a handful of calls', async () => {
    const nb = testNotebook({ dir: 'notes' });
    const mac = await nb.open('Mac', { create: true });
    for (let i = 0; i < 300; i++) mac.ops.createNote({ title: `Note ${i}`, markdown: `body ${i}` });
    await mac.engine.sync();

    const { transport } = github(nb.remote, { root: 'notes/' });
    const relayEngine = await GitNotebookEngine.open({
      transport,
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'agent', label: 'claude.ai' },
      clock: nb.clock,
      newId: nb.newId,
    });
    await relayEngine.sync();
    expect(titles({ engine: relayEngine } as unknown as Parameters<typeof titles>[0])).toHaveLength(
      300,
    );
    expect(transport.stats.tarballs).toBe(1);
    expect(transport.stats.requests).toBeLessThan(20);
  });
});

describe('a relay over GitHub and a Mac over git, on one notebook', () => {
  it('both write, both sync, and they converge', async () => {
    const nb = testNotebook({ dir: 'notes' });
    const mac = await nb.open('Mac', { create: true });
    const macNote = mac.ops.createNote({ title: 'From the Mac', markdown: 'typed here' });
    await mac.engine.sync();

    const { transport } = github(nb.remote, { root: 'notes/' });
    const relayEngine = await GitNotebookEngine.open({
      transport,
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'agent', label: 'claude.ai' },
      clock: nb.clock,
      newId: nb.newId,
    });
    await relayEngine.sync();
    expect(relayEngine.info?.id).toBe(NOTEBOOK_ID);
    const relay = new NotebookOps(relayEngine, nb.clock, nb.newId);
    expect(readTitle(relay.requireNote(macNote))).toBe('From the Mac');

    // Both edit at once; the relay pushes first, the Mac's push is rejected and rebuilt.
    nb.tick();
    relay.createNote({ title: 'From claude.ai', markdown: 'written by the relay' });
    mac.ops.createNote({ title: 'Also from the Mac', markdown: 'meanwhile' });
    await relayEngine.sync();
    const report = await mac.engine.sync();
    expect(report.attempts).toBeGreaterThanOrEqual(1);
    await relayEngine.sync();

    const expected = ['Also from the Mac', 'From claude.ai', 'From the Mac'];
    expect(titles(mac)).toEqual(expected);
    expect(titles({ engine: relayEngine } as unknown as Parameters<typeof titles>[0])).toEqual(
      expected,
    );
    // The rendered markdown is on the branch, under the notebook's directory.
    expect([...nb.rendered().keys()].some((path) => path.endsWith('From claude.ai.md'))).toBe(true);
  });
});
