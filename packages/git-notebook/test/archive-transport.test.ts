/**
 * A browser's transport to a big notebook (A2016): an engine over `ArchiveTransport` and the
 * GitHub transport a relay runs, on a fake GitHub that lists only so many files. The first sync is
 * one download; the syncs after it, and the next visit's, ask only what changed.
 */
import { describe, expect, it } from 'vitest';
import {
  ArchiveTransport,
  GitNotebookEngine,
  MemoryRemote,
  MemorySecrets,
  MemoryStorage,
  NotebookOps,
} from '../src';
import { wantsArchive } from '../src/archive-transport';
import { GitHubTransport } from '../src/github';
import { KvListings, memoryEngineKv, type EngineKv } from '../src/host';
import { FAKE_API, FAKE_REPO, FAKE_TOKEN, fakeGitHub } from './support/fake-github';
import { testNotebook, titles } from './support/notebooks';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function browser(remote: MemoryRemote, options: { root?: string; kv?: EngineKv } = {}) {
  const fake = fakeGitHub(remote);
  const github = new GitHubTransport({
    repository: FAKE_REPO,
    branch: 'main',
    root: options.root ?? '',
    token: () => Promise.resolve(FAKE_TOKEN),
    author: { name: 'Ryan', email: 'ryan@example.invalid' },
    api: FAKE_API,
    fetch: fake.fetch,
  });
  const kv = options.kv ?? memoryEngineKv();
  const transport = new ArchiveTransport(
    github,
    (head) => github.archive(head),
    new KvListings(kv),
  );
  const asked = (part: string) => fake.calls.filter((call) => call.includes(part)).length;
  return { fake, github, transport, kv, asked };
}

type Clone = Parameters<typeof titles>[0];

describe('a notebook too big for GitHub to list', () => {
  async function opened() {
    const nb = testNotebook({ dir: 'notes' });
    const mac = await nb.open('Mac', { create: true });
    const ids = Array.from({ length: 60 }, (_, i) =>
      mac.ops.createNote({ title: `Note ${i}`, markdown: `body ${i}` }),
    );
    await mac.engine.sync();
    const page = browser(nb.remote, { root: 'notes/' });
    page.fake.settings.listLimit = 20;
    const storage = new MemoryStorage();
    const secrets = new MemorySecrets();
    const open = (transport: ArchiveTransport) =>
      GitNotebookEngine.open({
        transport,
        storage,
        secrets,
        writer: { kind: 'device', label: 'Chrome' },
        clock: nb.clock,
        newId: nb.newId,
      });
    const engine = await open(page.transport);
    await engine.sync();
    return { nb, mac, ids, page, engine, open, clone: { engine } as unknown as Clone };
  }

  it('opens from one download, then asks only what changed', async () => {
    const { nb, mac, ids, page, engine, clone } = await opened();
    expect(titles(clone)).toHaveLength(60);
    expect(page.asked('/tarball/')).toBe(1);

    // Nothing changed: the branch's head is all it asks.
    page.fake.calls.length = 0;
    await engine.sync();
    expect(page.fake.calls).toHaveLength(1);

    nb.tick();
    mac.ops.createNote({ title: 'Later', markdown: 'on the Mac' });
    mac.ops.trash(ids[3]!);
    await mac.engine.sync();
    await engine.sync();
    expect(titles(clone)).toContain('Later');
    expect(page.asked('/tarball/')).toBe(0);
    expect(
      page.fake.calls.filter((call) => call.startsWith('GET') && call.includes('/git/trees/')),
    ).toEqual([]);
    // Its list is the commit's own.
    const head = nb.head()!;
    expect(new Map(await page.transport.list(head))).toEqual(
      new Map(nb.remote.commits.get(head)!.tree),
    );
  });

  it('pushes a change, and knows its own commit’s files', async () => {
    const { nb, mac, page, engine } = await opened();
    nb.tick();
    page.fake.calls.length = 0;
    new NotebookOps(engine, nb.clock, nb.newId).createNote({ title: 'Typed', markdown: 'here' });
    await engine.sync();
    await engine.sync();
    expect(page.asked('/compare/')).toBe(0);
    expect(page.asked('/tarball/')).toBe(0);
    await mac.engine.sync();
    expect(titles(mac)).toContain('Typed');
  });

  it('goes on in the next visit from the list it kept', async () => {
    const { nb, mac, page, open } = await opened();
    nb.tick();
    mac.ops.createNote({ title: 'While closed', markdown: 'on the Mac' });
    await mac.engine.sync();
    const next = browser(nb.remote, { root: 'notes/', kv: page.kv });
    next.fake.settings.listLimit = 20;
    const engine = await open(next.transport);
    await engine.sync();
    expect(titles({ engine } as unknown as Clone)).toContain('While closed');
    expect(next.asked('/tarball/')).toBe(0);
  });

  it('never takes a download cut short for the whole notebook', async () => {
    const { nb, page } = await opened();
    const cut = new ArchiveTransport(
      page.github,
      async (head) => {
        const whole = new Uint8Array(
          await new Response(await page.github.archive(head)).arrayBuffer(),
        );
        return new Blob([whole.slice(0, whole.length >> 1)]).stream();
      },
      new KvListings(memoryEngineKv()),
    );
    await expect(cut.list(nb.head()!)).rejects.toMatchObject({ code: 'network' });
    // The next try downloads it again.
    await expect(cut.list(nb.head()!)).rejects.toMatchObject({ code: 'network' });
    expect(page.asked('/tarball/')).toBe(3);
  });

  it('refuses a repository whose downloads leave files out', async () => {
    const remote = new MemoryRemote();
    const head = await remote.commitAs('main', {
      '.gitattributes': 'drafts/** export-ignore\n',
      'notes/a.md': 'a',
      'notes/b.md': 'b',
    });
    const { transport, fake } = browser(remote, { root: 'notes/' });
    fake.settings.listLimit = 1;
    await expect(transport.list(head)).rejects.toMatchObject({
      code: 'unlisted',
      message: expect.stringContaining('.gitattributes') as string,
    });
  });
});

describe('a notebook GitHub lists', () => {
  async function many(count: number) {
    const remote = new MemoryRemote();
    const files: Record<string, string> = {};
    for (let i = 0; i < count; i++) files[`n${i}.md`] = `note ${i}\n`;
    return { remote, head: await remote.commitAs('main', files) };
  }

  it('reads many files from one download, each checked against its blob', async () => {
    const { remote, head } = await many(200);
    const { transport, fake, asked } = browser(remote);
    fake.settings.tamper = (path, bytes) => (path === 'n3.md' ? encoder.encode('filtered') : bytes);
    const paths = [...(await transport.list(head)).keys()];
    expect((await transport.sizes(head, paths)).get('n7.md')).toBe(7);
    const read = await transport.read(head, paths);
    expect(read.size).toBe(200);
    expect(decoder.decode(read.get('n3.md'))).toBe('note 3\n');
    expect(decoder.decode(read.get('n7.md'))).toBe('note 7\n');
    expect(asked('/tarball/')).toBe(1);
    expect(asked('/git/blobs/')).toBe(1);
  });

  it('reads one by one what GitHub gives no download of', async () => {
    const { remote, head } = await many(60);
    const { transport, fake, asked } = browser(remote);
    fake.settings.tarball = false;
    const paths = [...(await transport.list(head)).keys()];
    expect((await transport.read(head, paths)).size).toBe(60);
    expect(asked('/tarball/')).toBe(1);
  });

  it('downloads a big notebook only for a good part of it', () => {
    expect(wantsArchive(24, 24)).toBe(false);
    expect(wantsArchive(25, 1_000)).toBe(true);
    expect(wantsArchive(100, 100_000)).toBe(false);
    expect(wantsArchive(500, 100_000)).toBe(true);
  });
});

describe('the kept list', () => {
  it('writes what changed, and the whole again after many changes', async () => {
    const kv = memoryEngineKv();
    const written: string[][] = [];
    const watched: EngineKv = {
      get: (key) => kv.get(key),
      entries: (prefix) => kv.entries(prefix),
      write: (puts, deletes) => {
        written.push(puts.map(([key]) => key));
        return kv.write(puts, deletes);
      },
    };
    const files = new Map(Array.from({ length: 3_000 }, (_, i) => [`n${i}`, 'a']));
    const listings = new KvListings(watched);
    expect(await listings.load()).toBeNull();
    await listings.save('one', new Map(files));
    files.delete('n1');
    files.set('n2', 'b');
    await listings.save('two', new Map(files));
    expect(written).toEqual([['listing', 'listing:later'], ['listing:later']]);
    expect(await new KvListings(kv).load()).toEqual({ head: 'two', files });
    for (let i = 10; i < 1_100; i++) files.set(`n${i}`, 'c');
    await listings.save('three', new Map(files));
    expect(written.at(-1)).toEqual(['listing', 'listing:later']);
    expect(await new KvListings(kv).load()).toEqual({ head: 'three', files });
  });
});
