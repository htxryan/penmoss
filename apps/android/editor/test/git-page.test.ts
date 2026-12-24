/**
 * The git engine page (T50 G7, A872–A876) through its frames, as the app drives it: a fake app
 * serves git from an in-memory remote, the writer's secret and the owner checks, and calls the
 * page's notes server as Room's sync does. A second engine (the Mac's and the CLI's code, here
 * straight over the same remote) syncs beside it.
 */
import {
  GitNotebookEngine,
  MemoryRemote,
  MemorySecrets,
  MemoryStorage,
  MemoryTransport,
  GitTransportError,
  NotebookOps,
  type GitTransport,
} from '@penmoss/git-notebook';
import { readTitle, initNote, setTitle } from '@penmoss/model/note';
import { writeContract } from '@penmoss/test-kit/contracts';
import { setProperty } from '@penmoss/model/properties';
import { readThreads } from '@penmoss/model/comments';
import { mergedSettings, readSettings, readWorkspace, setSetting } from '@penmoss/model/workspace';
import { recordAgentSession, sessionKey } from '@penmoss/model/agent-sessions';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { resolve as resolvePath } from 'node:path';
import * as Y from '@y/y';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The tree's quiet path reads nothing (PEN-292): readWorkspace as it is, watched.
vi.mock('@penmoss/model/workspace', async (importOriginal) => {
  const real = await importOriginal<typeof import('@penmoss/model/workspace')>();
  return { ...real, readWorkspace: vi.fn(real.readWorkspace) };
});
import { memoryEngineKv } from '@penmoss/git-notebook/host';
import { BridgeTransport } from '../src/git/bridge-transport';
import { Channel, ChannelError, type FramePort } from '../src/git/channel';
import { decodeFrame, encodeFrame, FrameError } from '../src/git/frames';
import { serveEngine, serveGuard } from '../src/git/page';
import { commitPurges } from '@penmoss/git-notebook/purge-check';
import { setBody } from '@penmoss/model/history';
import { NOTE_ROOT } from '@penmoss/model/replica';
import { keepOnceOn, SHIPPED } from '@penmoss/plugins';
import { zipOf } from '@penmoss/git-notebook/testing/archives';
import { parseMarkdown } from '@penmoss/core';
import { docToDelta } from '@y/prosemirror';
import {
  AndroidGitHost,
  describeAndroidFailure as describeFailure,
  type GitSyncStatus,
} from '../src/git/host';
import { captureNoteId } from '../src/git/rpc/handlers/capture';
import type { NotebookAnswer } from '../src/git/rpc/context';
import contract from '../../contract/git-engine-v1.json';
import settingsContract from '../../contract/settings-v1.json';
import baseScreenContract from '../../contract/base-screen-v1.json';
import newBaseContract from '../../contract/new-base-v1.json';
import pluginsContract from '../../contract/plugins-v1.json';

// The engine's real git work (hashing, packing, two engines over one remote) takes about 0.2 s a
// test alone and several seconds when other suites share the CPUs, past vitest's 5 s
// default: the file gets the 60 s that the engine's own suite (packages/git-notebook) has (A1378).
vi.setConfig({ testTimeout: 60_000 });

const NOTEBOOK = '01JBNOTEBOOK00000000000001';
const NOTE = '01JBNOTE000000000000000001';
const FOLDER = '01JBF0000000000000000000B1';
const SECOND_NOTE = '01JBNOTE000000000000000003';

/** Two ports joined back to back, delivering on a later turn as the WebView does. */
function pipe(): [FramePort, FramePort] {
  const listeners: Array<((frame: Uint8Array) => void) | null> = [null, null];
  const port = (me: 0 | 1): FramePort => ({
    send: (frame) => {
      const copy = frame.slice();
      setTimeout(() => listeners[me === 0 ? 1 : 0]?.(copy), 0);
    },
    listen: (listener) => {
      listeners[me] = listener;
    },
  });
  return [port(0), port(1)];
}

/**
 * Every fake app's channel, so each test stops its pages' hosts when it ends. A host left running
 * keeps its push and pull timers, real ones, and they fire during a later test: into the sync
 * cadence's spy on `AndroidGitHost.prototype.syncNow` they were a push 5 s in (CI, PR #201).
 */
const apps: Channel[] = [];

/** The app's side: git over a MemoryTransport, the secret, the owner checks. */
function fakeApp(options: {
  remote: MemoryRemote;
  confirm?: (noteId: string) => boolean;
  transport?: (base: MemoryTransport) => GitTransport;
  /**
   * The app's commit check for copies (A886), as Android's main runs it: a copy whose original is
   * deleted for good at head is refused (`purge_raced`) unless the person confirmed it (`keeps`).
   */
  guard?: boolean;
  /** AI Descriptions as the app answers (PEN-161): none set up unless a test gives one. */
  ai?: { config: Record<string, unknown>; prompts: string[]; text: string };
}) {
  const [appPort, pagePort] = pipe();
  const base = new MemoryTransport({
    remote: options.remote,
    branch: 'main',
    root: '',
    author: { name: 'Ryan on the Pixel', email: 'ryan@example.invalid' },
    clock: () => Date.UTC(2026, 9, 29, 15),
  });
  const git = options.transport ? options.transport(base) : base;
  let secret: string | null = null;
  const purges: string[] = [];
  const restores: Array<[string, number]> = [];
  const cancels = { count: 0 };
  const statuses: GitSyncStatus[] = [];
  const changed = { count: 0 };
  const logs: string[] = [];
  /** What the page handed Room to keep aside (A886): each copy withheld from the push. */
  const withheld: Array<{
    noteId: string;
    origin: string;
    title: string;
    folderId: string | null;
    update: Uint8Array;
  }> = [];
  /** Copies the person confirmed keeping and syncing (the owner check), until they land. */
  const keeps = new Set<string>();
  const wrap = async <T>(run: () => Promise<T>) => {
    try {
      return await run();
    } catch (error) {
      if (error instanceof GitTransportError)
        throw new ChannelError(error.code, error.message, error.hostMessage);
      throw error;
    }
  };
  const app = new Channel(appPort, {
    'git.fetch': () => wrap(() => git.fetch()),
    'git.list': (args) => wrap(async () => [...(await git.list((args as string[])[0]!))]),
    'git.sizes': (args) =>
      wrap(async () => [
        ...(await git.sizes!((args as [string, string[]])[0], (args as [string, string[]])[1])),
      ]),
    'git.changed': (args) =>
      wrap(() => git.changed((args as string[])[0]!, (args as string[])[1]!)),
    'git.read': (args) =>
      wrap(async () => [
        ...(await git.read((args as [string, string[]])[0], (args as [string, string[]])[1])),
      ]),
    // As the app answers them (A1789): one directory's files with their sizes, then blobs by id.
    ...blobOps(git),
    'git.commit': (args) => {
      const [head, changes, message] = args as [
        string | null,
        Array<[string, Uint8Array | null]>,
        string,
      ];
      return wrap(async () => {
        if (options.guard) {
          const purges = await commitPurges(base, '', head, new Map(changes));
          if (purges.raced.some((id) => !keeps.has(id))) {
            throw new ChannelError('purge_raced', 'A copy of a note deleted for good');
          }
        }
        return git.commit(head, new Map(changes), message);
      });
    },
    'git.push': (args) => wrap(() => git.push((args as string[])[0]!)),
    'git.log': (args) => wrap(() => git.log((args as [{ paths?: string[]; limit?: number }])[0])),
    'git.maintain': () => null,
    'git.cancel': () => {
      cancels.count++;
      return null;
    },
    'secret.get': () => secret,
    'secret.set': (value) => {
      secret = String(value);
      return null;
    },
    'owner.purge': (args) => {
      const noteId = String((args as { noteId: string }).noteId);
      if (options.confirm && !options.confirm(noteId))
        throw new ChannelError('not_confirmed', 'Not confirmed');
      purges.push(noteId);
      return null;
    },
    'copy.withhold': (args) => {
      for (const copy of (args as { copies: typeof withheld }).copies) withheld.push(copy);
      return null;
    },
    'ai.config': () => options.ai?.config ?? { ready: false },
    'ai.describe': (args) => {
      options.ai?.prompts.push(String((args as { prompt: string }).prompt));
      return { ok: true, text: options.ai?.text ?? '' };
    },
    'owner.restore': (args) => {
      const input = args as { noteId: string; version: number };
      restores.push([input.noteId, input.version]);
      return null;
    },
  });
  apps.push(app);
  app.on('status', (status) => statuses.push(status as GitSyncStatus));
  app.on('changed', () => changed.count++);
  app.on('log', (line) => logs.push(String(line)));
  const kv = memoryEngineKv();
  serveEngine(pagePort, { open: () => Promise.resolve(kv), forget: () => Promise.resolve() });
  /** One of the app's calls to the notebook (A1753, A1984), as `{ ok, code, json }`. */
  const call = async (op: string, args: Record<string, unknown> = {}, bytes?: Uint8Array) => {
    const answer = (await app.call('notebook', { op, args, bytes })) as NotebookAnswer;
    if (answer.ok)
      return {
        ok: true,
        code: null as string | null,
        json: answer.value as Record<string, unknown> | null,
      };
    const { code, message, keys, settings } = answer;
    return {
      ok: false,
      code,
      json: { error: { code, message, keys, settings } } as Record<string, unknown>,
    };
  };
  return {
    app,
    call,
    purges,
    restores,
    cancels,
    statuses,
    changed,
    logs,
    base,
    kv,
    withheld,
    keeps,
  };
}

/** The app's `git.listDir` and `git.readBlobs` (A1789), as JGitTransport answers them. */
function blobOps(git: GitTransport) {
  const known = new Map<string, Uint8Array>();
  return {
    'git.listDir': (args: unknown) => {
      const [commits, dir] = args as [string[], string];
      return (async () => {
        const { files, blobs } = await git.readDir!(commits, dir);
        for (const [id, bytes] of blobs) known.set(id, bytes);
        return commits.map((commit) => [
          commit,
          [...(files.get(commit) ?? [])].map(([path, blob]) => [
            path,
            blob,
            blobs.get(blob)?.byteLength ?? 0,
          ]),
        ]);
      })();
    },
    'git.readBlobs': (args: unknown) =>
      (args as [string[]])[0].flatMap((id) => {
        const bytes = known.get(id);
        return bytes ? [[id, bytes]] : [];
      }),
  };
}

/** A note as the phone's editor makes one: its own doc, its own client id. */
function editorNote(title: string, clientID = 4242) {
  const doc = new Y.Doc();
  doc.clientID = clientID;
  initNote(doc, { id: NOTE, created: '2026-10-29T10:00:00-05:00', kind: 'note' }, title);
  return doc;
}

async function settle(app: Channel) {
  return (await app.call('sync', { reason: 'now' })) as GitSyncStatus;
}

afterEach(async () => {
  vi.useRealTimers();
  // A page with no host yet (none opened, or forgotten) answers too: stop is a no-op there.
  await Promise.all(apps.splice(0).map((app) => app.call('stop', null, 5_000)));
});

describe('frames (A873)', () => {
  it('carry bytes as bytes, and read the contract examples Kotlin reads too', () => {
    const bytes = new Uint8Array([0, 1, 2, 250]);
    const frame = encodeFrame({ k: 'call', id: 7, op: 'git.read', a: ['abc', [['a.yjs', bytes]]] });
    const back = decodeFrame(frame);
    expect(back).toEqual({ k: 'call', id: 7, op: 'git.read', a: ['abc', [['a.yjs', bytes]]] });
    const fromHex = (hex: string) =>
      Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
    const toHex = (bytes: Uint8Array) =>
      Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    for (const example of contract.frames) {
      const decoded = decodeFrame(fromHex(example.hex));
      expect(
        JSON.parse(
          JSON.stringify(decoded, (_, value: unknown) =>
            value instanceof Uint8Array ? { bytes: Array.from(value) } : value,
          ),
        ),
      ).toEqual(example.message);
      expect(toHex(encodeFrame(decoded))).toBe(example.hex);
    }
    expect(() => decodeFrame(new Uint8Array([0, 0, 0, 9, 1]))).toThrow(FrameError);
    expect(() => decodeFrame(encodeFrame({ k: 'x', a: new Uint8Array([1]) }).slice(0, -1))).toThrow(
      FrameError,
    );
  });
});

describe('search made ready (A2019)', () => {
  const open = (front: boolean) => ({
    notebookId: NOTEBOOK,
    name: 'Work',
    create: true,
    host: 'github.com',
    label: 'Penmoss for Android (Pixel)',
    front,
    warmDelayMs: 10,
  });

  it('once the app is in front, and not before', async () => {
    const phone = fakeApp({ remote: new MemoryRemote() });
    await phone.app.call('open', open(false));
    expect((await settle(phone.app)).phase).toBe('synced');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(phone.logs).toEqual([]);
    await phone.app.call('front', { front: true });
    await vi.waitFor(() => expect(phone.logs).toEqual([expect.stringMatching(/^search ready in/)]));
  });

  it('on a new phone, only after its first sync', async () => {
    const remote = new MemoryRemote();
    const mac = fakeApp({ remote });
    await mac.app.call('open', open(false));
    expect((await settle(mac.app)).phase).toBe('synced');
    let down = true;
    const phone = fakeApp({
      remote,
      transport: (base) => {
        const fetch = base.fetch.bind(base);
        base.fetch = () =>
          down ? Promise.reject(new GitTransportError('network', 'No network')) : fetch();
        return base;
      },
    });
    const ready = () => phone.logs.filter((line) => line.startsWith('search ready'));
    await phone.app.call('open', { ...open(true), create: false });
    expect((await settle(phone.app)).phase).toBe('offline');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(ready()).toEqual([]);
    down = false;
    expect((await settle(phone.app)).phase).toBe('synced');
    await vi.waitFor(() => expect(ready()).toHaveLength(1));
  });
});

describe('the notes server (A874)', () => {
  it('answers a tree that has not moved without reading the notebook again (PEN-292)', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: true,
      host: 'github.com',
      label: 'Penmoss for Android (Pixel)',
      front: true,
    });
    expect((await settle(phone.app)).phase).toBe('synced');
    const hash = (await phone.call('tree')).json?.['hash'] as string;
    vi.mocked(readWorkspace).mockClear();
    // A pass with nothing new: the same hash, and nothing listed to work it out.
    expect((await phone.call('tree', { since: hash })).json).toEqual({ hash, unchanged: true });
    expect((await phone.call('changes', { since: Number.MAX_SAFE_INTEGER })).ok).toBe(true);
    expect(vi.mocked(readWorkspace)).not.toHaveBeenCalled();
    // A change: the next pass gets the whole tree, with it.
    await phone.call('createFolder', { id: FOLDER, name: 'Plans', parentId: null });
    const moved = (await phone.call('tree', { since: hash })).json;
    expect(moved?.['unchanged']).toBeUndefined();
    expect(moved?.['hash']).not.toBe(hash);
    expect((moved?.['folders'] as Array<{ name: string }>).map((folder) => folder.name)).toEqual([
      'Plans',
    ]);
  });

  it('makes a notebook, takes a note the phone made, files it, pushes it, and the Mac reads it', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: true,
      host: 'github.com',
      label: 'Penmoss for Android (Pixel)',
      front: true,
    });
    const first = await settle(phone.app);
    expect(first.phase).toBe('synced');
    const tree = await phone.call('tree');
    expect(tree.ok).toBe(true);
    expect(tree.json?.['folders']).toEqual([]);
    const made = await phone.call('createFolder', {
      id: FOLDER,
      name: 'Plans',
      parentId: null,
    });
    expect(made.ok).toBe(true);
    const doc = editorNote('Plan');
    const batch = await phone.call('batch', {
      notes: [
        { id: NOTE, update: [toBase64(Y.encodeStateAsUpdate(doc))], folderId: FOLDER, text: true },
      ],
    });
    const reply = (batch.json?.['notes'] as Array<Record<string, unknown>>)[0]!;
    expect(reply['applied']).toBe(1);
    expect(reply['error']).toBeNull();
    expect(reply['filed']).toEqual({ folderId: FOLDER });
    expect(typeof reply['epoch']).toBe('string');
    expect(reply['textHash']).toMatch(/^[0-9a-f]{64}$/);
    const synced = await settle(phone.app);
    expect(synced.phase).toBe('synced');
    expect(synced.pending).toEqual([]);
    // The Mac (the same engine over system git there; the remote itself here) has it, filed.
    const mac = await GitNotebookEngine.open({
      transport: new MemoryTransport({
        remote,
        branch: 'main',
        root: '',
        author: { name: 'Mac', email: 'mac@example.invalid' },
      }),
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'device', label: 'Penmoss for Mac' },
    });
    await mac.sync();
    expect(readTitle(mac.replica.note(NOTE)!)).toBe('Plan');
    expect(
      readWorkspace(mac.replica.workspace).notes.find((note) => note.id === NOTE)?.folderId,
    ).toBe(FOLDER);
    // Every commit carries the writer's trailer and is a fast-forward on the head (A822, A825).
    for (const commit of remote.history('main')) {
      expect(commit.parents.length).toBeLessThanOrEqual(1);
      expect(commit.message).toMatch(
        /Penmoss-Writer: [0-9A-Z]{26} \(device "Penmoss for Android \(Pixel\)"\)/,
      );
    }

    // The Mac renames it and sets two properties; the phone's next pass sees the change (with
    // the values, in the note's order, for bases: B5) and fetches only what it lacks.
    setTitle(mac.replica.note(NOTE)!, 'Plan B');
    setProperty(mac.replica.note(NOTE)!, 'status', 'Reading');
    setProperty(mac.replica.note(NOTE)!, 'rating', 4);
    await mac.sync();
    const before = phone.changed.count;
    await settle(phone.app);
    expect(phone.changed.count).toBeGreaterThan(before);
    const changes = await phone.call('changes', { since: 0 });
    const row = (changes.json?.['notes'] as Array<Record<string, unknown>>).find(
      (each) => each['id'] === NOTE,
    )!;
    expect(row['title']).toBe('Plan B');
    expect(row['properties']).toEqual({ status: 'Reading', rating: 4 });
    expect(Object.keys(row['properties'] as object)).toEqual(['status', 'rating']);
    const cursor = reply['stateVector'] as string;
    const again = await phone.call('batch', {
      notes: [{ id: NOTE, stateVector: cursor, epoch: reply['epoch'] }],
    });
    const delta = (again.json?.['notes'] as Array<Record<string, unknown>>)[0]!;
    Y.applyUpdate(doc, fromBase64(delta['update'] as string));
    expect(readTitle(doc)).toBe('Plan B');
  });

  it('keeps a picture read from the clone, so it shows while the clone is made again (A1625)', async () => {
    const remote = new MemoryRemote();
    let broken = false;
    const phone = fakeApp({
      remote,
      transport: (base) =>
        Object.assign(Object.create(Object.getPrototypeOf(base) as object) as GitTransport, base, {
          list: (head: string) =>
            broken ? Promise.reject(new Error('no clone')) : base.list(head),
          read: (head: string, paths: readonly string[]) =>
            broken ? Promise.reject(new Error('no clone')) : base.read(head, paths),
        }),
    });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: true,
      host: 'github.com',
      label: 'Penmoss for Android (Pixel)',
      front: true,
    });
    await settle(phone.app);
    // The Mac adds two pictures to the branch.
    const pictures = ['one', 'two'].map((word) => new TextEncoder().encode(`png ${word}`));
    const names: string[] = [];
    for (const bytes of pictures) {
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      names.push(
        Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(''),
      );
    }
    const mac = new MemoryTransport({
      remote,
      branch: 'main',
      root: '',
      author: { name: 'Mac', email: 'mac@example.invalid' },
    });
    const head = await mac.fetch();
    const commit = await mac.commit(
      head,
      new Map(names.map((sha, i) => [`attachments/${sha}.png`, pictures[i]!] as const)),
      'pictures',
    );
    await mac.push(commit!);
    await settle(phone.app);
    const get = async (sha: string) =>
      (await phone.app.call('notebook', {
        op: 'attachment',
        args: { sha256: sha },
      })) as NotebookAnswer;
    const first = await get(names[0]!);
    expect(first.ok && new TextDecoder().decode(first.bytes)).toBe('png one');
    // The clone is gone (made again past its size): the one read shows still; the other is "not here", never a 500.
    broken = true;
    const again = await get(names[0]!);
    expect(again.ok && new TextDecoder().decode(again.bytes)).toBe('png one');
    expect(await get(names[1]!)).toMatchObject({ ok: false, code: 'not_found' });
    // Back, the other is read and kept too.
    broken = false;
    expect((await get(names[1]!)).ok).toBe(true);
  });

  it('a copy made on another store (its epoch) is replaced, never merged (A1735)', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    const doc = editorNote('Kept');
    await phone.call('batch', {
      notes: [{ id: NOTE, update: [toBase64(Y.encodeStateAsUpdate(doc))] }],
    });
    const stale = await phone.call('batch', {
      notes: [
        {
          id: NOTE,
          epoch: 'git-000000000000000000000000',
          update: [toBase64(Y.encodeStateAsUpdate(editorNote('Lost', 99)))],
        },
      ],
    });
    const reply = (stale.json?.['notes'] as Array<Record<string, unknown>>)[0]!;
    expect(reply['error']).toBe('Epoch mismatch');
    const whole = new Y.Doc();
    Y.applyUpdate(whole, fromBase64(reply['update'] as string));
    expect(readTitle(whole)).toBe('Kept');
  });

  it('Delete for good asks the owner first; refused, nothing is marked; confirmed, it is gone', async () => {
    const remote = new MemoryRemote();
    let allow = false;
    const phone = fakeApp({ remote, confirm: () => allow });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    await phone.call('batch', {
      notes: [
        {
          id: NOTE,
          update: [toBase64(Y.encodeStateAsUpdate(editorNote('Secret')))],
          folderId: null,
        },
      ],
    });
    await settle(phone.app);
    const refused = await phone.call('purgeNote', { id: NOTE });
    expect(refused.ok).toBe(false);
    expect(refused.code).toBe('not_confirmed');
    allow = true;
    const done = await phone.call('purgeNote', { id: NOTE });
    expect(done.ok).toBe(true);
    expect(phone.purges).toEqual([NOTE]);
    const changes = await phone.call('changes', { since: 0 });
    const row = (changes.json?.['notes'] as Array<Record<string, unknown>>).find(
      (each) => each['id'] === NOTE,
    )!;
    expect(row['purged']).toBe(true);
    const gone = await phone.call('batch', {
      notes: [{ id: NOTE, epoch: 'x', update: [] }],
    });
    expect((gone.json?.['notes'] as Array<Record<string, unknown>>)[0]!['error']).toBe('Gone');
  });

  it('Keep note takes back a Delete for good that has not landed, and Undo marks it again (A855)', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    await phone.call('batch', {
      notes: [
        { id: NOTE, update: [toBase64(Y.encodeStateAsUpdate(editorNote('Kept')))], folderId: null },
      ],
    });
    await settle(phone.app);
    expect((await phone.call('purgeNote', { id: NOTE })).ok).toBe(true);
    const purged = async () => {
      const changes = await phone.call('changes', { since: 0 });
      return (
        (changes.json?.['notes'] as Array<Record<string, unknown>>).find(
          (each) => each['id'] === NOTE,
        )?.['purged'] === true
      );
    };
    expect(await purged()).toBe(true);
    await phone.app.call('keep', { noteId: NOTE, keep: true });
    // The sync goes on: the note is read back from the branch, and the phone gets it again.
    await settle(phone.app);
    expect(await purged()).toBe(false);
    const mac = await GitNotebookEngine.open({
      transport: new MemoryTransport({
        remote,
        branch: 'main',
        root: '',
        author: { name: 'Mac', email: 'mac@example.invalid' },
      }),
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'device', label: 'Mac' },
    });
    await mac.sync();
    expect(readTitle(mac.replica.note(NOTE)!)).toBe('Kept');
    await phone.app.call('keep', { noteId: NOTE, keep: false });
    expect(await purged()).toBe(true);
    await expect(phone.app.call('keep', { noteId: '../x', keep: true })).rejects.toThrow();
  });

  it('captures go to the Inbox or today, offline, once each', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    const capture = {
      id: '01JBCAPTURE000000000000001',
      text: 'Call Sam\nabout the plan',
      destination: 'inbox',
      capturedAt: Date.UTC(2026, 9, 29, 15),
      timeZone: 'America/Chicago',
    };
    const first = await phone.call('capture', capture);
    expect(first.json).toMatchObject({ changed: true, destination: 'inbox' });
    const retry = await phone.call('capture', capture);
    expect(retry.json).toMatchObject({ changed: false, noteId: first.json?.['noteId'] });
    const daily = await phone.call('capture', {
      ...capture,
      id: '01JBCAPTURE000000000000002',
      destination: 'daily',
    });
    expect(daily.json).toMatchObject({ changed: true, destination: 'daily' });
    const tree = await phone.call('tree');
    const folders = (tree.json?.['folders'] as Array<{ name: string }>)
      .map((folder) => folder.name)
      .sort();
    expect(folders).toEqual(['10', '2026', 'Inbox', 'Journal']);
    // The phone's own capture ids are its drafts' UUIDs: taken, the note's id a ULID made from it.
    const uuid = '3f2b8c1e-9d4a-4b7e-8f00-1a2b3c4d5e6f';
    const shared = await phone.call('capture', {
      ...capture,
      id: uuid,
      text: 'A link\nhttps://example.com',
    });
    expect(shared.ok).toBe(true);
    const noteId = String(shared.json?.['noteId']);
    expect(noteId).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    expect(await captureNoteId(uuid)).toBe(noteId);
    expect(await captureNoteId('01JBN0000000000000000000P1')).toBe('01JBN0000000000000000000P1');
    expect((await phone.call('capture', { ...capture, id: '../x' })).code).toBe('invalid_request');
  });

  it('a web clip: the page read and composed here, then a new Inbox note with its source (PEN-213)', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    const html =
      '<html><head><title>Raised Beds</title><meta property="og:site_name" content="Plot"></head>' +
      '<body><article><h1>Raised Beds</h1><p>Raised beds warm up early in spring and drain well, ' +
      'so seedlings go in sooner. Fill them with good compost and topsoil.</p><h2>Building</h2>' +
      '<p>Use untreated timber, four boards high, and line the base with card to stop weeds.</p>' +
      '<img src="/bed.png" alt="A finished bed"></article></body></html>';
    const read = (await phone.app.call('notebook', {
      op: 'clipRead',
      args: { url: 'https://plot.example/beds', contentType: 'text/html; charset=utf-8' },
      bytes: new TextEncoder().encode(html),
    })) as NotebookAnswer;
    expect(read.ok).toBe(true);
    const page = (read.ok ? read.value : null) as { page: { title: string; pictures: string[] } };
    expect(page.page.title).toBe('Raised Beds');
    expect(page.page.pictures).toEqual(['https://plot.example/bed.png']);
    const path = `attachments/${'b'.repeat(64)}.png`;
    const composed = await phone.call('clipCompose', {
      url: 'https://plot.example/beds',
      finalUrl: 'https://plot.example/beds',
      text: 'https://plot.example/beds for the allotment',
      page: page.page,
      stored: { 'https://plot.example/bed.png': path },
      screenshot: null,
    });
    expect(composed.json).toMatchObject({
      title: 'Raised Beds',
      source: 'https://plot.example/beds',
    });
    const body = String(composed.json?.['body']);
    expect(body).toContain('for the allotment');
    expect(body).toContain('## Building');
    expect(body).toContain(`![A finished bed](${path})`);
    // Sent as the phone sends a capture: always a new Inbox note, whatever the destination.
    const sent = await phone.call('capture', {
      id: '01JBCAPTURE00000000000CLIP',
      text: body,
      destination: 'daily',
      capturedAt: Date.UTC(2026, 11, 2, 15),
      clip: { title: 'Raised Beds', source: 'https://plot.example/beds' },
    });
    expect(sent.json).toMatchObject({ changed: true, destination: 'inbox' });
    await settle(phone.app);
    const head = remote.branches.get('main')!;
    const tree = remote.commits.get(head)!.tree;
    const file = [...tree.keys()].find((name) => name.endsWith('Raised Beds.md'));
    expect(file).toMatch(/^Inbox\//);
    const markdown = new TextDecoder().decode(remote.blobs.get(tree.get(file!)!));
    expect(markdown).toContain('source: https://plot.example/beds');
    expect(markdown).toMatch(/^## Building$/m);
    // A clip with no title or a source that isn't a web address is refused.
    const bad = await phone.call('capture', {
      id: '01JBCAPTURE00000000000CLI2',
      text: 'x',
      destination: 'inbox',
      capturedAt: Date.UTC(2026, 11, 2, 15),
      clip: { title: 'X', source: 'file:///etc/passwd' },
    });
    expect(bad.code).toBe('invalid_request');
  });

  it('the first run’s sample notes: the guide and the garden note, its drawing, pushed; once (PEN-211)', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    const wrote = await phone.call('sampleNotes', {});
    expect(wrote.ok).toBe(true);
    const guide = String(wrote.json?.['id']);
    expect(guide).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    // Room gets them by sync, as any note.
    const changes = await phone.call('changes', { since: 0 });
    const titles = (changes.json?.['notes'] as Array<Record<string, unknown>>)
      .map((row) => row['title'])
      .sort();
    expect(titles).toEqual(['Garden Plan', 'Welcome to Penmoss']);
    // Once only: a notebook with notes gets none.
    expect((await phone.call('sampleNotes', {})).json).toEqual({ id: null });
    await settle(phone.app);
    // The Mac reads the guide, in the phone's words, with its comment, and the drawing's files.
    const mac = await GitNotebookEngine.open({
      transport: new MemoryTransport({
        remote,
        branch: 'main',
        root: '',
        author: { name: 'Mac', email: 'mac@example.invalid' },
      }),
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'device', label: 'Penmoss for Mac' },
    });
    await mac.sync();
    const doc = mac.replica.note(guide)!;
    expect(readTitle(doc)).toBe('Welcome to Penmoss');
    expect(readThreads(doc).map((thread) => thread.author.label)).toEqual(['Penmoss']);
    const tree = remote.commits.get(remote.branches.get('main')!)!.tree;
    const kept = [...tree.keys()].filter((path) => path.startsWith('attachments/'));
    expect(kept.map((path) => path.split('.').pop()).sort()).toEqual(['excalidraw', 'svg']);
  });

  it('a push that fails still delivers what its fetch brought, and says when it tries again', async () => {
    const remote = new MemoryRemote();
    let pushes = 0;
    const phone = fakeApp({
      remote,
      transport: (base) =>
        Object.assign(Object.create(base) as MemoryTransport, {
          push: async (commit: string) => {
            if (++pushes > 1) throw new GitTransportError('network', 'offline');
            return base.push(commit);
          },
        }),
    });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: true,
      host: 'github.com',
    });
    await settle(phone.app);
    const mac = await GitNotebookEngine.open({
      transport: new MemoryTransport({
        remote,
        branch: 'main',
        root: '',
        author: { name: 'Mac', email: 'mac@example.invalid' },
      }),
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'device', label: 'Penmoss for Mac' },
    });
    await mac.sync();
    const ops = new NotebookOps(mac);
    const id = ops.createNote({ title: 'From the Mac', markdown: 'hello' });
    await mac.sync();
    // The phone has an edit to push (so the push runs and fails), and the fetch brings the Mac's.
    await phone.call('batch', {
      notes: [{ id: NOTE, update: [toBase64(Y.encodeStateAsUpdate(editorNote('Mine')))] }],
    });
    const changedBefore = phone.changed.count;
    const status = await settle(phone.app);
    expect(status.phase).toBe('offline');
    expect(status.detail).toContain('Can’t reach github.com');
    expect(status.nextRetryAt).toBeGreaterThan(Date.now());
    expect(phone.changed.count).toBeGreaterThan(changedBefore);
    const changes = await phone.call('changes', { since: 0 });
    expect(
      (changes.json?.['notes'] as Array<{ id: string; title: string }>).find((row) => row.id === id)
        ?.title,
    ).toBe('From the Mac');
  });

  it('a sync that hangs is stopped at its limit, cancels the git running, and counts as offline (A859)', async () => {
    const remote = new MemoryRemote();
    let hang = false;
    const phone = fakeApp({
      remote,
      transport: (base) =>
        Object.assign(Object.create(base) as MemoryTransport, {
          fetch: () => (hang ? new Promise<string | null>(() => undefined) : base.fetch()),
        }),
    });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: true,
      host: 'github.com',
    });
    await settle(phone.app);
    hang = true;
    const status = (await phone.app.call('sync', {
      reason: 'background',
      limitMs: 200,
    })) as GitSyncStatus;
    expect(status.phase).toBe('offline');
    expect(status.code).toBe('timeout');
    expect(phone.cancels.count).toBe(1);
    // Never "syncing" after it: every status it told the app ends the sync.
    expect(phone.statuses.at(-1)?.phase).toBe('offline');
  });
});

describe('AI Descriptions on the phone (PEN-161)', () => {
  it('sets a folder and the notebook, says where a note’s setting comes from, and describes it now', async () => {
    const remote = new MemoryRemote();
    const ai = {
      config: { ready: true, global: false, when: 'sync', pauseS: 120, prompt: 'About {{title}}' },
      prompts: [] as string[],
      text: 'The plan for the week.',
    };
    const phone = fakeApp({ remote, ai });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: true,
      host: 'github.com',
      label: 'Penmoss for Android (Pixel)',
      front: true,
    });
    await settle(phone.app);
    await phone.call('createFolder', { id: FOLDER, name: 'Plans', parentId: null });
    const planNote = editorNote('Plan');
    setBody(planNote, docToDelta(parseMarkdown('Groceries and the garden.').doc));
    await phone.call('batch', {
      notes: [
        {
          id: NOTE,
          update: [toBase64(Y.encodeStateAsUpdate(planNote))],
          folderId: FOLDER,
          text: true,
        },
      ],
    });
    expect((await phone.call('aiSetting', { folderId: FOLDER })).json).toEqual({
      value: 'inherit',
    });
    expect((await phone.call('aiNote', { id: NOTE })).json).toMatchObject({
      ready: true,
      effective: { on: false, source: { level: 'global' } },
    });
    // The notebook says On; then the folder says Off, which is closer.
    expect((await phone.call('setAiSetting', { value: 'on' })).json).toEqual({
      value: 'on',
    });
    expect((await phone.call('aiNote', { id: NOTE })).json).toMatchObject({
      effective: { on: true, source: { level: 'notebook', name: 'Work' } },
    });
    await phone.call('setAiSetting', { folderId: FOLDER, value: 'off' });
    expect((await phone.call('aiNote', { id: NOTE })).json).toMatchObject({
      effective: { on: false, source: { level: 'folder', id: FOLDER, name: 'Plans' } },
    });
    expect((await phone.call('setAiSetting', { folderId: 'nope', value: 'on' })).code).toBe(
      'invalid_request',
    );
    expect((await phone.call('setAiSetting', { folderId: FOLDER, value: 'yes' })).code).toBe(
      'invalid_request',
    );
    // Off: Describe Now sends nothing.
    expect((await phone.call('describeNow', { id: NOTE })).json).toMatchObject({
      ok: false,
      code: 'not-sent',
    });
    expect(ai.prompts).toEqual([]);
    await phone.call('setAiSetting', { folderId: FOLDER, value: 'on' });
    // Describe Notes Now asks first how many would go, and sends none until it is told to.
    expect((await phone.call('describeAll', { count: true })).json).toEqual({ count: 1 });
    expect(ai.prompts).toEqual([]);
    expect((await phone.call('describeNow', { id: NOTE })).json).toEqual({
      ok: true,
      text: 'The plan for the week.',
    });
    expect(ai.prompts).toEqual(['About Plan']);
    // Described: Describe Notes Now has nothing left to send.
    expect((await phone.call('describeAll', {})).json).toEqual({ count: 0 });
    // Back to Inherit takes the notebook's value away.
    expect((await phone.call('setAiSetting', { value: 'inherit' })).json).toEqual({
      value: 'inherit',
    });
  });
});

describe('tag descriptions on the phone (A1677)', () => {
  it('writes, clears and generates a tag’s description, and the tree carries them', async () => {
    const remote = new MemoryRemote();
    const ai = {
      // No tag prompt from the app: core's default is sent.
      config: { ready: false, global: false, when: 'pause', pauseS: 120, prompt: '' },
      prompts: [] as string[],
      text: '  "Raised beds and what grows in them."  ',
    };
    const phone = fakeApp({ remote, ai });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    const note = (id: string, title: string, markdown: string) => {
      const doc = new Y.Doc();
      initNote(doc, { id, created: '2026-10-29T10:00:00-05:00', kind: 'note' }, title);
      setBody(doc, docToDelta(parseMarkdown(markdown).doc));
      return { id, update: [toBase64(Y.encodeStateAsUpdate(doc))], folderId: null, text: true };
    };
    await phone.call('batch', {
      notes: [
        note(NOTE, 'Beds', 'Raised #garden beds, #summer only'),
        note(SECOND_NOTE, 'Seeds', 'Order #garden/seeds'),
      ],
    });

    // By hand: kept as typed, a blank one clears it, and the tree carries what is kept.
    const put = (tag: unknown, description: unknown) =>
      phone.call('setTagDescription', { tag, description });
    expect((await put('#Summer', 'Hot months.')).json).toEqual({
      tag: 'summer',
      description: 'Hot months.',
    });
    expect((await put('not a tag', 'x')).code).toBe('invalid_request');
    expect((await phone.call('tree')).json?.['tagDescriptions']).toEqual({
      summer: 'Hot months.',
    });
    expect((await put('summer', '   ')).json).toEqual({ tag: 'summer', description: null });
    expect((await phone.call('tree')).json?.['tagDescriptions']).toEqual({});

    // No provider on this phone: nothing is sent.
    expect((await phone.call('describeTag', { tag: 'garden' })).json).toEqual({
      ok: false,
      code: 'no-provider',
      message: 'Choose an AI provider in Settings → AI Descriptions.',
    });
    expect(ai.prompts).toEqual([]);

    // With one: the default tag prompt, with the notes and the other tags, and the answer kept.
    ai.config.ready = true;
    expect((await phone.call('describeTag', { tag: 'garden' })).json).toEqual({
      ok: true,
      text: 'Raised beds and what grows in them.',
    });
    expect(ai.prompts).toHaveLength(1);
    expect(ai.prompts[0]).toContain('Tag: #garden\n');
    expect(ai.prompts[0]).toContain('Notebook: Work\n');
    expect(ai.prompts[0]).toContain('Notes with it: 2\n');
    expect(ai.prompts[0]).toContain('Other tags on these notes: #garden/seeds (1), #summer (1)');
    expect(ai.prompts[0]).toContain('- Beds: Raised #garden beds, #summer only');
    expect(ai.prompts[0]).toContain('- Seeds: Order #garden/seeds');
    expect((await phone.call('tree')).json?.['tagDescriptions']).toEqual({
      garden: 'Raised beds and what grows in them.',
    });

    // Generate All: the tags with none, or every tag when replacing; each written as it comes.
    // Its dialog asks first how many, from the same set.
    expect((await phone.call('tagsToDescribe')).json).toEqual({
      missing: 2,
      all: 3,
    });
    expect((await phone.call('describeAllTags', {})).json).toEqual({
      count: 2,
    });
    await vi.waitFor(async () =>
      expect(
        Object.keys((await phone.call('tree')).json?.['tagDescriptions'] as object).sort(),
      ).toEqual(['garden', 'garden/seeds', 'summer']),
    );
    expect((await phone.call('tagsToDescribe')).json).toEqual({
      missing: 0,
      all: 3,
    });
    expect((await phone.call('describeAllTags', {})).json).toEqual({
      count: 0,
    });
    expect((await phone.call('describeAllTags', { replace: true })).json).toEqual({ count: 3 });
  });
});

describe('deleting and merging tags on the phone (PEN-216)', () => {
  it('deletes a tag and merges another, with the descriptions, and each Undo puts them back', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    const note = (id: string, title: string, markdown: string) => {
      const doc = new Y.Doc();
      initNote(doc, { id, created: '2026-10-29T10:00:00-05:00', kind: 'note' }, title);
      setBody(doc, docToDelta(parseMarkdown(markdown).doc));
      return { id, update: [toBase64(Y.encodeStateAsUpdate(doc))], folderId: null, text: true };
    };
    await phone.call('batch', {
      notes: [
        note(NOTE, 'Beds', 'Raised #garden beds, #summer only'),
        note(SECOND_NOTE, 'Seeds', 'Order #garden/seeds'),
      ],
    });
    await phone.call('setTagDescription', { tag: 'garden', description: 'The plot.' });
    const tree = async () => (await phone.call('tree')).json;

    const deleted = await phone.call('changeTags', {
      changes: [{ from: 'garden' }],
    });
    expect(deleted.ok).toBe(true);
    expect((deleted.json?.['notes'] as string[]).sort()).toEqual([NOTE, SECOND_NOTE].sort());
    expect(deleted.json?.['descriptions']).toEqual({ garden: '' });
    expect((await tree())?.['tagDescriptions']).toEqual({});

    const undone = await phone.call('undoTagChange', { undo: deleted.json?.['undo'] });
    expect((undone.json?.['notes'] as string[]).sort()).toEqual([NOTE, SECOND_NOTE].sort());
    expect(undone.json?.['descriptions']).toEqual({ garden: 'The plot.' });
    expect((await tree())?.['tagDescriptions']).toEqual({ garden: 'The plot.' });
    expect((await phone.call('undoTagChange', { undo: deleted.json?.['undo'] })).code).toBe(
      'not_found',
    );

    const merged = await phone.call('changeTags', {
      changes: [{ from: 'garden', to: 'summer' }],
    });
    expect((merged.json?.['notes'] as string[]).sort()).toEqual([NOTE, SECOND_NOTE].sort());
    expect(merged.json?.['descriptions']).toEqual({ garden: '', summer: 'The plot.' });
    expect((await phone.call('changeTags', { changes: [] })).code).toBe('invalid_request');
    expect(
      (
        await phone.call('changeTags', {
          changes: [{ from: 'summer', to: 'summer/x' }],
        })
      ).code,
    ).toBe('invalid_request');
  });
});

describe('duplicate, and moving or copying between notebooks on the phone (PEN-217)', () => {
  it('duplicates a note, and carries a folder from one notebook’s page to another’s', async () => {
    const work = fakeApp({ remote: new MemoryRemote() });
    await work.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(work.app);
    const home = fakeApp({ remote: new MemoryRemote() });
    await home.app.call('open', {
      notebookId: '01JBNOTEBOOK00000000000002',
      name: 'Home',
      create: true,
    });
    await settle(home.app);
    const note = (id: string, title: string, markdown: string, folderId: string | null) => {
      const doc = new Y.Doc();
      initNote(doc, { id, created: '2026-10-29T10:00:00-05:00', kind: 'note' }, title);
      setBody(doc, docToDelta(parseMarkdown(markdown).doc));
      return { id, update: [toBase64(Y.encodeStateAsUpdate(doc))], folderId, text: true };
    };
    await work.call('createFolder', { id: FOLDER, name: 'Plans', parentId: null });
    await work.call('batch', {
      notes: [
        note(NOTE, 'Beds', 'Raised #garden beds', null),
        note(SECOND_NOTE, 'Seeds', 'Order #garden/seeds', FOLDER),
      ],
    });

    // Duplicate: just after it, "(copy)".
    const duplicated = await work.call('duplicateNote', { id: NOTE });
    expect(duplicated.ok).toBe(true);
    expect(duplicated.json).toMatchObject({ title: 'Beds (copy)', folderId: null });

    // Copy the folder to Home, its notes' tags left behind.
    expect((await work.call('transferBundle', {})).code).toBe('invalid_request');
    const bundled = await work.call('transferBundle', { folders: [FOLDER] });
    expect(bundled.ok).toBe(true);
    const bundle = bundled.json!['bundle'] as { notes: Array<{ id: string }> };
    expect(bundle.notes.map((each) => each.id)).toEqual([SECOND_NOTE]);
    const taken = await home.call('transferTake', {
      bundle,
      folderId: null,
      tags: false,
    });
    expect(taken.ok).toBe(true);
    const made = taken.json as { notes: Record<string, string>; folders: Record<string, string> };
    const copyId = made.notes[SECOND_NOTE]!;
    expect(copyId).not.toBe(SECOND_NOTE);
    const tree = (await home.call('tree')).json as {
      folders: Array<{ id: string; name: string }>;
    };
    expect(tree.folders).toEqual([
      expect.objectContaining({ id: made.folders[FOLDER], name: 'Plans' }),
    ]);

    // A move then puts the originals in Trash where they were.
    const removed = await work.call('transferRemove', {
      notes: [SECOND_NOTE],
      folders: [FOLDER],
    });
    expect(removed.json).toEqual({ notes: [SECOND_NOTE], folders: [FOLDER] });
    const trash = (await work.call('trash')).json as { notes: Array<{ id: string }> };
    expect(trash.notes.map((each) => each.id)).toContain(SECOND_NOTE);
  });
});

describe('bases on the phone (PEN-27)', () => {
  it('makes a base filtered to its folder, and names it in the tree and the changes', async () => {
    const phone = fakeApp({ remote: new MemoryRemote() });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    await phone.call('createFolder', { id: FOLDER, name: 'Plans', parentId: null });
    expect((await phone.call('createBase', { folderId: 7 })).code).toBe('invalid_request');
    const made = await phone.call('createBase', { folderId: FOLDER });
    expect(made.ok).toBe(true);
    const id = made.json!['id'] as string;
    const tree = (await phone.call('tree')).json as {
      notes: Array<{ id: string; folderId: string | null; kind?: string; period?: string }>;
    };
    expect(tree.notes).toEqual([expect.objectContaining({ id, folderId: FOLDER, kind: 'base' })]);
    expect(tree.notes[0]).not.toHaveProperty('period');
    const changes = (await phone.call('changes', { since: 0 })).json as {
      notes: Array<{ id: string; kind?: string; tags: string[] }>;
    };
    expect(changes.notes).toEqual([expect.objectContaining({ id, kind: 'base', tags: [] })]);
  });
});

describe('properties, embedded bases and plugin layouts on the phone (PEN-375–PEN-377)', () => {
  it('names the links that hold no note by their titles, for the phone to match (A2007)', async () => {
    const phone = fakeApp({ remote: new MemoryRemote() });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    const doc = new Y.Doc();
    initNote(doc, { id: NOTE, created: '2026-10-29T10:00:00-05:00', kind: 'note' }, 'Review');
    setBody(
      doc,
      docToDelta(parseMarkdown('Pack for [[Trip]] and [[trip]], then [[Rome|it]].').doc),
    );
    const update = [toBase64(Y.encodeStateAsUpdate(doc))];
    await phone.call('batch', { notes: [{ id: NOTE, update, folderId: null, text: true }] });
    const changes = (await phone.call('changes', { since: 0 })).json as {
      notes: { links: string[]; unresolved?: string[] }[];
    };
    expect(changes.notes).toMatchObject([{ links: [], unresolved: ['Trip', 'Rome'] }]);
  });

  it('lists, renames and deletes a property, embeds a base and gives a Map its rows', async () => {
    const phone = fakeApp({ remote: new MemoryRemote() });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    const note = (id: string, title: string, properties: Record<string, string>) => {
      const doc = new Y.Doc();
      initNote(doc, { id, created: '2026-10-29T10:00:00-05:00', kind: 'note' }, title);
      for (const [name, value] of Object.entries(properties)) setProperty(doc, name, value);
      return { id, update: [toBase64(Y.encodeStateAsUpdate(doc))], folderId: null, text: true };
    };
    await phone.call('batch', {
      notes: [
        note(NOTE, 'Paris', { place: '48.85, 2.35', stage: 'Visited' }),
        note(SECOND_NOTE, 'Lyon', { stage: 'Planned' }),
      ],
    });
    const listed = (await phone.call('listProperties')).json as {
      properties: { name: string; notes: number }[];
    };
    expect(listed.properties.map((row) => [row.name, row.notes])).toEqual([
      ['place', 1],
      ['stage', 2],
    ]);
    const notes = (await phone.call('propertyNotes', { name: 'stage' })).json as {
      notes: { title: string }[];
    };
    expect(notes.notes.map((each) => each.title)).toEqual(['Lyon', 'Paris']);
    const renamed = await phone.call('renameProperty', { from: 'stage', to: 'status' });
    expect(renamed.ok).toBe(true);
    expect((renamed.json!['notes'] as string[]).sort()).toEqual([NOTE, SECOND_NOTE].sort());

    const base = (await phone.call('createBase', { folderId: null, title: 'Places' })).json![
      'id'
    ] as string;
    const map = await phone.call('changeBase', {
      id: base,
      change: { op: 'addView', name: 'Map', layout: 'map' },
    });
    const view = map.json!['view'] as string;
    await phone.call('changeBase', {
      id: base,
      change: { op: 'setSetting', view, key: 'coordinates', value: 'note.place' },
    });
    const layout = (
      await phone.call('baseLayout', {
        id: base,
        view,
        options: [{ key: 'coordinates', type: 'property' }],
      })
    ).json as {
      view: { type: string };
      rows: { title: string; values: Record<string, unknown> }[];
    };
    expect(layout.view.type).toBe('map');
    expect(layout.rows.find((row) => row.title === 'Paris')?.values['note.place']).toBe(
      '48.85, 2.35',
    );

    const embed = (
      await phone.call('baseEmbed', { target: 'Places.base', view: 'Map', thisId: NOTE })
    ).json as { kind: string; view: { type: string } };
    expect(embed).toMatchObject({ kind: 'ok', view: { type: 'map' } });
    expect(
      (
        (await phone.call('baseEmbed', { target: 'Nope.base', thisId: NOTE })).json as {
          kind: string;
        }
      ).kind,
    ).toBe('missing');

    const deleted = await phone.call('deleteProperty', { name: 'place' });
    expect(deleted.json!['notes']).toEqual([NOTE]);
    // The snackbar's Undo (B3): the value back, while this page is open.
    const undone = await phone.call('undoPropertyChange', { undo: deleted.json!['undo'] });
    expect(undone.json!['notes']).toEqual([NOTE]);
    expect((await phone.call('undoPropertyChange', { undo: deleted.json!['undo'] })).code).toBe(
      'not_found',
    );
  });
});

describe('plugins and their items (PEN-296)', () => {
  const timeline = {
    id: 'com.example.timeline',
    name: 'Timeline',
    version: '0.1.0',
    api: 1,
    description: 'Timelines of dated notes.',
    author: 'Example',
    kinds: [
      {
        id: 'timeline',
        name: 'Timeline',
        icon: 'graph',
        storage: 'files',
        extension: 'timeline',
        viewer: 'view.html',
        new: { title: 'New Timeline…' },
      },
    ],
    permissions: ['bases'],
    network: ['api.example.com'],
  };

  it('lists the plugins with this phone’s state, makes and renames a page, and removes a folder', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    // The Mac adds a plugin's folder and one whose manifest can't load.
    const mac = new MemoryTransport({
      remote,
      branch: 'main',
      root: '',
      author: { name: 'Mac', email: 'mac@example.invalid' },
    });
    const text = (value: string) => new TextEncoder().encode(value);
    const commit = await mac.commit(
      await mac.fetch(),
      new Map([
        ['.penmoss/plugins/timeline/penmoss-plugin.json', text(JSON.stringify(timeline))],
        ['.penmoss/plugins/timeline/view.html', text('<p>Timeline</p>')],
        ['.penmoss/plugins/odd/penmoss-plugin.json', text('{"id": 3}')],
      ]),
      'plugins',
    );
    await mac.push(commit!);
    await settle(phone.app);

    // Every plugin is off until turned on, shipped ones too; turned on with less than it asks
    // now, a notebook's is paused.
    const off = (await phone.call('plugins', { states: '{}' })).json as {
      plugins: Array<{ id: string; status: string }>;
      broken: Array<{ folder: string }>;
    };
    expect(off.plugins.map((p) => [p.id, p.status])).toEqual([
      ['app.penmoss.pages', 'off'],
      ['app.penmoss.excalidraw', 'off'],
      ['app.penmoss.maps', 'off'],
      ['app.penmoss.dates', 'off'],
      ['app.penmoss.icons', 'off'],
      ['app.penmoss.tables', 'off'],
      ['app.penmoss.outliner', 'off'],
      ['app.penmoss.templater', 'off'],
      ['app.penmoss.mermaid', 'off'],
      ['app.penmoss.token-count', 'off'],
      ['app.penmoss.line-symbols', 'off'],
      ['app.penmoss.dad-jokes', 'off'],
      ['app.penmoss.hover-previews', 'off'],
      ['app.penmoss.workspaces', 'off'],
      ['app.penmoss.homepage', 'off'],
      ['app.penmoss.footnotes-tab', 'off'],
      ['app.penmoss.note-keys', 'off'],
      ['com.example.timeline', 'off'],
    ]);
    expect(off.broken.map((b) => b.folder)).toEqual(['odd']);
    // A phone that had Pages and Excalidraw before plugins began off keeps them on.
    const states = JSON.stringify({
      ...keepOnceOn({}, SHIPPED),
      'com.example.timeline': { on: true, permissions: ['bases'], network: [] },
    });
    const summary = (await phone.call('plugins', { states })).json!;
    // As Settings → Plugins and Turn On… draw it (PluginsSettingsTest): a contract Kotlin reads.
    writeContract(resolvePath(process.cwd(), '../contract/plugins-v1.json'), summary);
    expect(summary).toEqual(pluginsContract);
    const paused = (summary['plugins'] as Array<{ id: string; status: string }>).find(
      (plugin) => plugin.id === 'com.example.timeline',
    );
    expect(paused!.status).toBe('paused');

    // New Page… in a folder: Pages' Blank, a page in the tree and the changes.
    await phone.call('createFolder', { id: FOLDER, name: 'Plans', parentId: null });
    expect((await phone.call('createItem', { folderId: FOLDER, kind: 7 })).code).toBe(
      'invalid_request',
    );
    const made = await phone.call('createItem', {
      folderId: FOLDER,
      kind: 'app.penmoss.pages/page',
      ext: 'page',
      title: 'Launch Plan',
    });
    expect(made.ok).toBe(true);
    const id = made.json!['id'] as string;
    const tree = (await phone.call('tree')).json as {
      notes: Array<{ id: string; folderId: string | null; kind?: string }>;
    };
    expect(tree.notes).toEqual([
      expect.objectContaining({ id, folderId: FOLDER, kind: 'app.penmoss.pages/page' }),
    ]);
    expect((await phone.call('renameItem', { id, title: 7 })).code).toBe('invalid_request');
    expect((await phone.call('renameItem', { id, title: 'Launch Plan 2027' })).ok).toBe(true);
    const changes = (await phone.call('changes', { since: 0 })).json as {
      notes: Array<{ id: string; kind?: string; title: string }>;
    };
    expect(changes.notes).toEqual([
      expect.objectContaining({ id, kind: 'app.penmoss.pages/page', title: 'Launch Plan 2027' }),
    ]);
    await settle(phone.app);
    // The page's files are in the notebook, rendered as a folder of them.
    const paths = [...(await mac.list((await mac.fetch())!)).keys()];
    expect(paths.filter((path) => path.includes('Launch Plan 2027.page/')).sort()).toEqual([
      'Plans/Launch Plan 2027.page/app.js',
      'Plans/Launch Plan 2027.page/index.html',
      'Plans/Launch Plan 2027.page/style.css',
    ]);

    // Describe It (A1874): what it should be, on the page as a thread sent to the session.
    const target = { writer: 'w1', session: 'a'.repeat(24), label: 'Claude Code · notes' };
    expect(
      (
        await phone.call('createItem', {
          folderId: FOLDER,
          kind: 'app.penmoss.pages/page',
          ext: 'page',
          target: 3,
        })
      ).code,
    ).toBe('invalid_request');
    const described = await phone.call('createItem', {
      folderId: FOLDER,
      kind: 'app.penmoss.pages/page',
      ext: 'page',
      title: 'Weather',
      describe: '  A five-day forecast for Austin.  ',
      target,
    });
    const threads = (await phone.call('baseThreads', { id: described.json!['id'] })).json as {
      threads: Array<{ quote: string; target?: unknown; comments: Array<{ body: string }> }>;
    };
    expect(threads.threads).toEqual([
      expect.objectContaining({
        target,
        comments: [expect.objectContaining({ body: 'A five-day forecast for Austin.' })],
      }),
    ]);
    await settle(phone.app);
    // Remove… takes the folder out for every device, and a bad name is refused.
    expect((await phone.call('removePlugin', { folder: 3 })).code).toBe('invalid_request');
    expect((await phone.call('removePlugin', { folder: 'timeline' })).ok).toBe(true);
    await settle(phone.app); // as PluginsModel.remove does: the sync takes the removal in
    const after = (await phone.call('plugins', { states: '{}' })).json as {
      plugins: Array<{ id: string }>;
    };
    expect(after.plugins.map((p) => p.id)).toEqual([
      'app.penmoss.pages',
      'app.penmoss.excalidraw',
      'app.penmoss.maps',
      'app.penmoss.dates',
      'app.penmoss.icons',
      'app.penmoss.tables',
      'app.penmoss.outliner',
      'app.penmoss.templater',
      'app.penmoss.mermaid',
      'app.penmoss.token-count',
      'app.penmoss.line-symbols',
      'app.penmoss.dad-jokes',
      'app.penmoss.hover-previews',
      'app.penmoss.workspaces',
      'app.penmoss.homepage',
      'app.penmoss.footnotes-tab',
      'app.penmoss.note-keys',
    ]);
    const message = remote.commits.get(remote.branches.get('main')!)!.message;
    expect(message).toMatch(/^Penmoss: remove plugin timeline \[skip ci\]/);
  });

  it('Install from GitHub: says what an archive adds and asks, then puts it in the notebook (PEN-296 T9)', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    const zip = (manifest: object) =>
      zipOf({ 'penmoss-plugin.json': JSON.stringify(manifest), 'view.html': '<p>Timeline</p>' });
    const origin = (release: string) =>
      JSON.stringify({ repo: 'jo/timeline', release, branch: null, commit: null });
    const first = { kind: 'zip', origin: origin('v0.1.0'), states: '{}' };
    const firstZip = zip(timeline);
    expect((await phone.call('pluginPreview', { ...first, origin: 'nope' }, firstZip)).code).toBe(
      'invalid_request',
    );
    expect((await phone.call('pluginPreview', first)).code).toBe('invalid_request');
    const empty = await phone.call('pluginPreview', first, zipOf({ 'README.md': 'hi' }));
    expect(empty.ok).toBe(false);
    expect(empty.code).toBeTruthy();
    const preview = await phone.call('pluginPreview', first, firstZip);
    const { bytes, staged, ...shown } = preview.json as Record<string, unknown>;
    expect(typeof bytes).toBe('number');
    expect(typeof staged).toBe('string');
    expect(shown).toEqual({
      id: 'com.example.timeline',
      name: 'Timeline',
      author: 'Example',
      description: 'Timelines of dated notes.',
      version: 'v0.1.0',
      repo: 'jo/timeline',
      adds: 'Timeline items',
      asks: ['Read Your Bases', 'Reach api.example.com'],
      more: [],
      update: false,
    });
    // Install names the preview: the app sends the archive once.
    expect((await phone.call('installPlugin', { staged, states: '{}' })).json).toEqual({
      id: 'com.example.timeline',
      folder: 'com.example.timeline',
    });
    // A preview installs once; then, or after the page reloads, the app sends the archive again.
    const gone = await phone.call('installPlugin', { staged, states: '{}' });
    expect(gone.ok).toBe(false);
    expect(gone.code).toBe('plugin_preview_gone');
    await settle(phone.app);
    const listed = (await phone.call('plugins', { states: '{}' })).json as {
      plugins: Array<{
        id: string;
        status: string;
        origin: { version: string; repo: string } | null;
      }>;
    };
    expect(listed.plugins.find((p) => p.id === 'com.example.timeline')).toMatchObject({
      status: 'off',
      origin: { repo: 'jo/timeline', release: 'v0.1.0', version: 'v0.1.0' },
    });

    // An update that asks for more says so, and replaces the folder.
    const next = { ...first, origin: origin('v0.2.0') };
    const nextZip = zip({ ...timeline, version: '0.2.0', permissions: ['bases', 'notes'] });
    expect((await phone.call('pluginPreview', next, nextZip)).json).toMatchObject({
      update: true,
      version: 'v0.2.0',
      more: ['Read Your Notes'],
    });
    expect((await phone.call('installPlugin', next, nextZip)).ok).toBe(true);

    // Another repository's plugin with the same id is refused, never put over it (A1877),
    // whether the app names its preview or sends it again.
    const impostor = {
      ...first,
      origin: JSON.stringify({
        repo: 'someone/impostor',
        release: 'v9',
        branch: null,
        commit: null,
      }),
    };
    const refused = await phone.call('pluginPreview', impostor, firstZip);
    expect(refused.code).toBe('plugin_clash');
    expect(JSON.stringify(refused.json)).toContain(
      'The notebook has Timeline from github.com/jo/timeline with the same id.',
    );
    expect((await phone.call('installPlugin', impostor, firstZip)).code).toBe('plugin_clash');
    const mac = new MemoryTransport({
      remote,
      branch: 'main',
      root: '',
      author: { name: 'Mac', email: 'mac@example.invalid' },
    });
    const head = (await mac.fetch())!;
    const read = await mac.read(head, [
      '.penmoss/plugins/com.example.timeline/penmoss-origin.json',
    ]);
    expect(
      JSON.parse(
        new TextDecoder().decode(
          read.get('.penmoss/plugins/com.example.timeline/penmoss-origin.json'),
        ),
      ),
    ).toMatchObject({ release: 'v0.2.0' });
    expect(remote.commits.get(remote.branches.get('main')!)!.message).toMatch(
      /^Penmoss: add plugin com.example.timeline \[skip ci\]/,
    );
  });
});

describe('the guard (A876)', () => {
  it('names the notes a commit deletes for good from the head the app reads, never the page', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote, confirm: () => true });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    await phone.call('batch', {
      notes: [
        {
          id: NOTE,
          update: [toBase64(Y.encodeStateAsUpdate(editorNote('Budget')))],
          folderId: null,
        },
      ],
    });
    await settle(phone.app);
    const head = remote.branches.get('main')!;
    const [appPort, guardPort] = pipe();
    serveGuard(guardPort);
    const reader = phone.base;
    const app = new Channel(appPort, {
      'head.list': async (args) => [...(await reader.list((args as string[])[1]!))],
      'head.read': async (args) => [
        ...(await reader.read(
          (args as [string, string, string[]])[1],
          (args as [string, string, string[]])[2],
        )),
      ],
    });
    const titles = (await app.call('guard.titles', {
      localId: 'L',
      root: '',
      head,
      ids: [NOTE],
    })) as Array<[string, string]>;
    expect(titles).toEqual([[NOTE, 'Budget']]);
    // A workspace log with the note marked deleted for good: the guard says so.
    const mac = await GitNotebookEngine.open({
      transport: new MemoryTransport({
        remote,
        branch: 'main',
        root: '',
        author: { name: 'Mac', email: 'm@example.invalid' },
      }),
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'device', label: 'Mac' },
    });
    await mac.sync();
    new NotebookOps(mac).purge(NOTE);
    const workspaceLog = `.penmoss/workspace/${mac.writer!.id}.yjs`;
    const verdict = (await app.call('guard.commit', {
      localId: 'L',
      root: '',
      head,
      changes: [[workspaceLog, Y.encodeStateAsUpdate(mac.replica.workspace)]],
    })) as { added: string[]; reversed: string[]; shrunk: string[] };
    expect(verdict.added).toEqual([NOTE]);
    expect(verdict.reversed).toEqual([]);
    expect(await app.call('guard.purgedAt', { localId: 'L', root: '', head })).toEqual([]);
  });
});

describe('templates, Merge into Note and Open Random Note on the phone (PEN-363, PEN-373)', () => {
  it('lists templates with their properties, reads one, merges notes and picks one at random', async () => {
    const phone = fakeApp({ remote: new MemoryRemote() });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    const note = (id: string, title: string, markdown: string, folderId: string | null) => {
      const doc = new Y.Doc();
      initNote(doc, { id, created: '2026-10-29T10:00:00-05:00', kind: 'note' }, title);
      setBody(doc, docToDelta(parseMarkdown(markdown).doc));
      return { id, update: [toBase64(Y.encodeStateAsUpdate(doc))], folderId, text: true };
    };
    await phone.call('createFolder', { id: FOLDER, name: 'Templates', parentId: null });
    await phone.call('batch', {
      notes: [
        note(NOTE, 'Meeting', '# {{title}}\n\nAgenda', FOLDER),
        note(SECOND_NOTE, 'Kitchen', 'Tiles. See [[Beds]].', null),
      ],
    });
    expect((await phone.call('templates', {})).json).toEqual({ folderId: null, templates: [] });
    expect(
      (
        await phone.call('putSettings', {
          set: { 'template.folder': FOLDER },
          base: { 'template.folder': null },
        })
      ).ok,
    ).toBe(true);
    const listed = await phone.call('templates', {});
    expect(listed.json).toMatchObject({
      folderId: FOLDER,
      templates: [{ id: NOTE, title: 'Meeting', properties: {} }],
    });
    const content = await phone.call('templateContent', { id: NOTE });
    expect(content.json).toMatchObject({ title: 'Meeting', markdown: '# {{title}}\n\nAgenda\n' });
    expect((await phone.call('templateContent', { id: SECOND_NOTE })).code).toBe(
      'template_not_found',
    );

    // Random: another note than the open one; in a folder, its note.
    expect((await phone.call('randomNote', { except: NOTE })).json).toEqual({ id: SECOND_NOTE });
    expect((await phone.call('randomNote', { folderId: FOLDER })).json).toEqual({ id: NOTE });

    // Merge the kitchen into the meeting: at its start, and the kitchen in Trash.
    const merged = await phone.call('mergeNotes', { id: SECOND_NOTE, into: NOTE, place: 'start' });
    expect(merged.ok).toBe(true);
    expect(merged.json).toMatchObject({ id: NOTE, mergedFromId: SECOND_NOTE });
    expect((await phone.call('randomNote', {})).json).toEqual({ id: NOTE });
    expect((await phone.call('mergeNotes', { id: NOTE, into: NOTE })).code).toBe('invalid_request');
  });
});

describe('bringing back Room’s old copies (A886)', () => {
  const macOf = (remote: MemoryRemote, create: boolean) =>
    GitNotebookEngine.open({
      transport: new MemoryTransport({
        remote,
        branch: 'main',
        root: '',
        author: { name: 'Mac', email: 'mac@example.invalid' },
      }),
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'device', label: 'Penmoss for Mac' },
      ...(create ? { create: { id: NOTEBOOK, name: 'Work' } } : {}),
    });
  const clock = () => Date.UTC(2026, 9, 30, 9);
  const headText = (remote: MemoryRemote) => {
    const head = remote.branches.get('main')!;
    return [...remote.commits.get(head)!.tree.values()].map((blob) =>
      new TextDecoder().decode(remote.blobs.get(blob)),
    );
  };

  it('a Delete for good that a waiting sync fetches leaves nothing brought back (the race)', async () => {
    const remote = new MemoryRemote();
    const mac = await macOf(remote, true);
    const ops = new NotebookOps(mac, clock);
    const id = ops.createNote({ title: 'Passwords', markdown: 'hunter2' });
    await mac.sync();
    // Room's old copy: git's note, and an edit the cleared store took in and never pushed.
    const old = new Y.Doc();
    Y.applyUpdate(old, Y.encodeStateAsUpdate(mac.replica.note(id)!));
    setTitle(old, 'Passwords, edited');
    let holding = false;
    let release: (() => void) | null = null;
    const phone = fakeApp({
      remote,
      transport: (base) =>
        Object.assign(Object.create(base) as MemoryTransport, {
          fetch: async () => {
            if (holding) await new Promise<void>((resolve) => (release = resolve));
            return base.fetch();
          },
        }),
    });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: false,
      host: 'github.com',
      roomEpochs: ['the-cleared-store'],
    });
    expect((await settle(phone.app)).phase).toBe('synced');
    // Elsewhere it is deleted for good, and that lands.
    ops.purge(id);
    await mac.sync();
    // The phone's next sync is held at its fetch; recovery of the note queues behind it.
    holding = true;
    const syncing = phone.app.call('sync', { reason: 'now' });
    await vi.waitFor(() => expect(release).not.toBeNull());
    const recovering = phone.app.call('recover', {
      token: 'pass-1',
      noteId: id,
      first: true,
      pieces: [{ n: 0, s: toBase64(Y.encodeStateAsUpdate(old)) }],
      folderId: null,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    holding = false;
    release!();
    await syncing;
    expect(await recovering).toEqual({ status: 'done' });
    expect((await settle(phone.app)).phase).toBe('synced');
    // Nothing of it at head, and no note came back under a new id.
    expect(headText(remote).some((text) => text.includes('hunter2'))).toBe(false);
    const reader = await macOf(remote, false);
    await reader.sync();
    expect(reader.replica.noteIds().map((each) => readTitle(reader.replica.note(each)!))).toEqual(
      [],
    );
  });

  const oldCopyOf = (mac: GitNotebookEngine, noteId: string, title: string) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(mac.replica.note(noteId)!));
    setTitle(doc, title);
    return toBase64(Y.encodeStateAsUpdate(doc));
  };
  const recoverOn = (phone: ReturnType<typeof fakeApp>, noteId: string, s: string, token: string) =>
    phone.app.call('recover', {
      token,
      noteId,
      first: true,
      pieces: [{ n: 0, s }],
      folderId: null,
    }) as Promise<{ status: string; id: string; title: string }>;
  /** The phone's editor types into a note: its body becomes `markdown`, uploaded as Room does. */
  const typeInto = async (phone: ReturnType<typeof fakeApp>, noteId: string, markdown: string) => {
    const down = await phone.call('batch', { notes: [{ id: noteId }] });
    const held = (down.json?.['notes'] as Array<Record<string, unknown>>)[0]!;
    const doc = new Y.Doc();
    doc.clientID = 4343;
    Y.applyUpdate(doc, fromBase64(held['update'] as string));
    const before = Y.encodeStateVector(doc);
    setBody(doc, docToDelta(parseMarkdown(markdown).doc));
    const up = await phone.call('batch', {
      notes: [
        {
          id: noteId,
          epoch: held['epoch'],
          update: [toBase64(Y.encodeStateAsUpdate(doc, before))],
        },
      ],
    });
    return (up.json?.['notes'] as Array<Record<string, unknown>>)[0]!;
  };
  const bodyText = (doc: Y.Doc) => JSON.stringify(doc.get(NOTE_ROOT).toDeltaDeep());

  it('a Delete for good landing after the phone’s last fetch withholds the copy: kept on the phone only, nothing of it pushed', async () => {
    const remote = new MemoryRemote();
    const mac = await macOf(remote, true);
    const ops = new NotebookOps(mac, clock);
    const id = ops.createNote({ title: 'Passwords', markdown: 'hunter2' });
    const kept = ops.createNote({ title: 'Groceries', markdown: 'milk' });
    await mac.sync();
    const passwords = oldCopyOf(mac, id, 'Passwords, edited');
    const groceries = oldCopyOf(mac, kept, 'Groceries, edited');
    const phone = fakeApp({ remote, guard: true });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: false,
      host: 'github.com',
      roomEpochs: ['the-cleared-store'],
    });
    expect((await settle(phone.app)).phase).toBe('synced');
    // Deleted for good elsewhere after the phone's last fetch: the phone cannot know yet.
    ops.purge(id);
    await mac.sync();
    const copy = await recoverOn(phone, id, passwords, 'p');
    expect(copy).toMatchObject({ status: 'recovered' });
    expect(await recoverOn(phone, kept, groceries, 'g')).toMatchObject({ status: 'recovered' });
    // Its sync fetches the purge first: the copy of the purged note is withheld, handed to Room
    // whole, and the other is pushed.
    expect((await settle(phone.app)).phase).toBe('synced');
    expect(phone.withheld.map((each) => [each.noteId, each.origin, each.title])).toEqual([
      [copy.id, id, 'Passwords, edited (recovered)'],
    ]);
    const kept1 = new Y.Doc();
    Y.applyUpdate(kept1, phone.withheld[0]!.update);
    expect(bodyText(kept1)).toContain('hunter2');
    expect(headText(remote).some((text) => text.includes('hunter2'))).toBe(false);
    const reader = await macOf(remote, false);
    await reader.sync();
    const titles = () =>
      readWorkspace(reader.replica.workspace)
        .notes.map((note) => readTitle(reader.replica.note(note.id)!))
        .sort();
    expect(titles()).toEqual(['Groceries', 'Groceries, edited (recovered)']);
    // Once on the branch the link stays, and a later purge of the original leaves the copy.
    new NotebookOps(reader, clock).purge(kept);
    await reader.sync();
    expect((await settle(phone.app)).phase).toBe('synced');
    await reader.sync();
    expect(titles()).toEqual(['Groceries, edited (recovered)']);
    expect(phone.withheld).toHaveLength(1);
  });

  it('a Delete for good of the original made on this phone pushes its copy, with what was typed on it (the probe)', async () => {
    const remote = new MemoryRemote();
    const mac = await macOf(remote, true);
    const ops = new NotebookOps(mac, clock);
    const id = ops.createNote({ title: 'Passwords', markdown: 'hunter2' });
    await mac.sync();
    const phone = fakeApp({ remote, guard: true });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: false,
      host: 'github.com',
      roomEpochs: ['the-cleared-store'],
    });
    expect((await settle(phone.app)).phase).toBe('synced');
    const copy = await recoverOn(phone, id, oldCopyOf(mac, id, 'Passwords NEWEDIT'), 'p');
    expect(copy).toMatchObject({ status: 'recovered', title: 'Passwords NEWEDIT (recovered)' });
    expect((await typeInto(phone, copy.id, 'hunter2\n\nTYPEDLATER'))['error']).toBeNull();
    // The person deletes the stale original for good; the owner check names only the original.
    expect((await phone.call('purgeNote', { id: id })).ok).toBe(true);
    expect(phone.purges).toEqual([id]);
    expect((await settle(phone.app)).phase).toBe('synced');
    // The copy and what was typed on it are pushed: the person chose to delete only the original.
    expect(phone.withheld).toEqual([]);
    expect(headText(remote).some((text) => text.includes('TYPEDLATER'))).toBe(true);
    const reader = await macOf(remote, false);
    await reader.sync();
    const notes = readWorkspace(reader.replica.workspace).notes;
    expect(notes.map((note) => readTitle(reader.replica.note(note.id)!))).toEqual([
      'Passwords NEWEDIT (recovered)',
    ]);
    expect(bodyText(reader.replica.note(copy.id)!)).toContain('TYPEDLATER');
  });

  it('a purge fetched from another device withholds the copy with its typing; Save their text has it all, and Keep and sync pushes it once confirmed', async () => {
    const remote = new MemoryRemote();
    const mac = await macOf(remote, true);
    const ops = new NotebookOps(mac, clock);
    const id = ops.createNote({ title: 'Passwords', markdown: 'hunter2' });
    await mac.sync();
    const phone = fakeApp({ remote, guard: true });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: false,
      host: 'github.com',
      roomEpochs: ['the-cleared-store'],
    });
    expect((await settle(phone.app)).phase).toBe('synced');
    const copy = await recoverOn(phone, id, oldCopyOf(mac, id, 'Passwords NEWEDIT'), 'p');
    expect((await typeInto(phone, copy.id, 'hunter2\n\nTYPEDLATER'))['error']).toBeNull();
    // Room has listed it, as its passes do.
    await phone.call('changes', { since: 0 });
    // Offline from the phone, another device deletes the original for good.
    ops.purge(id);
    await mac.sync();
    expect((await settle(phone.app)).phase).toBe('synced');
    // Withheld, never deleted: Room has the whole copy, the typing too, and nothing reached head.
    expect(phone.withheld.map((each) => [each.noteId, each.origin, each.title])).toEqual([
      [copy.id, id, 'Passwords NEWEDIT (recovered)'],
    ]);
    const kept = phone.withheld[0]!;
    const whole = new Y.Doc();
    Y.applyUpdate(whole, kept.update);
    expect(bodyText(whole)).toContain('TYPEDLATER');
    expect(
      headText(remote).some((text) => text.includes('hunter2') || text.includes('TYPEDLATER')),
    ).toBe(false);
    const changes = await phone.call('changes', { since: 0 });
    expect(
      (changes.json?.['notes'] as Array<Record<string, unknown>>).find(
        (row) => row['id'] === copy.id,
      ),
    ).toMatchObject({ purged: true });
    // What is typed on it after stays with Room's copy: the page never takes it back in.
    const editor = new Y.Doc();
    editor.clientID = 4343;
    Y.applyUpdate(editor, kept.update);
    const seen = Y.encodeStateVector(editor);
    setBody(editor, docToDelta(parseMarkdown('hunter2\n\nTYPEDLATER\n\nAND MORE').doc));
    const late = await phone.call('batch', {
      notes: [
        {
          id: copy.id,
          epoch: null,
          update: [toBase64(Y.encodeStateAsUpdate(editor, seen))],
        },
      ],
    });
    expect((late.json?.['notes'] as Array<Record<string, unknown>>)[0]).toMatchObject({
      error: 'Gone',
    });
    expect(headText(remote).some((text) => text.includes('AND MORE'))).toBe(false);
    // Save their text: the whole copy, the typing included.
    const saved = (await phone.app.call('recover.text', {
      token: 'save',
      noteId: copy.id,
      first: true,
      pieces: [{ n: 0, s: toBase64(kept.update) }],
    })) as { title: string; markdown: string };
    expect(saved.title).toBe('Passwords NEWEDIT (recovered)');
    expect(saved.markdown).toContain('TYPEDLATER');
    const keep = (token: string) =>
      phone.app.call('copy.keep', {
        token,
        noteId: copy.id,
        origin: id,
        folderId: null,
        first: true,
        pieces: [{ n: 0, s: toBase64(kept.update) }],
      });
    // Keep and sync without the person's confirmation: main refuses it and nothing lands; the next
    // sync withholds it again, for the person.
    expect(await keep('k1')).toMatchObject({ status: 'kept' });
    expect((await settle(phone.app)).code).toBe('purge_raced');
    expect(headText(remote).some((text) => text.includes('TYPEDLATER'))).toBe(false);
    expect((await settle(phone.app)).phase).toBe('synced');
    expect(phone.withheld).toHaveLength(2);
    // Confirmed (the owner check names the copy): pushed as a new note, its typing with it.
    phone.keeps.add(copy.id);
    expect(await keep('k2')).toMatchObject({
      status: 'kept',
      title: 'Passwords NEWEDIT (recovered)',
    });
    expect((await settle(phone.app)).phase).toBe('synced');
    expect(headText(remote).some((text) => text.includes('TYPEDLATER'))).toBe(true);
    const reader = await macOf(remote, false);
    await reader.sync();
    expect(
      readWorkspace(reader.replica.workspace).notes.map((note) =>
        readTitle(reader.replica.note(note.id)!),
      ),
    ).toEqual(['Passwords NEWEDIT (recovered)']);
    expect(bodyText(reader.replica.note(copy.id)!)).toContain('TYPEDLATER');
    // On the branch, it stays: later syncs never withhold it again.
    expect((await settle(phone.app)).phase).toBe('synced');
    expect(phone.withheld).toHaveLength(2);
  });

  it('a pass and Save their text on the same copy, over 4 MB, never mix their parts', async () => {
    const remote = new MemoryRemote();
    // A note git never had: a long one, more than 4 MB of base64 in Room.
    const scratch = await macOf(new MemoryRemote(), true);
    const lines = Array.from({ length: 100_000 }, (_, n) => `Line ${n + 1} of the long note, kept`);
    const id = new NotebookOps(scratch, clock).createNote({ title: 'Long notes', markdown: '' });
    // The body parseMarkdown(lines.join('\n')) makes, one paragraph, built from the schema and
    // put in place whole. Parsing 3.6 MB of markdown, and diffing it into the note, took 4–5 s
    // of the test's 5 s on their own (PEN-113); the size is what the test is about.
    const { schema } = parseMarkdown('').doc.type;
    const body = schema.node('doc', null, [
      schema.node('paragraph', null, [schema.text(lines.join('\n'))]),
    ]);
    const root = scratch.replica.note(id)!.get(NOTE_ROOT);
    root.delete(0, root.length);
    root.applyDelta(docToDelta(body));
    const encoded = toBase64(Y.encodeStateAsUpdate(scratch.replica.note(id)!));
    expect(encoded.length).toBeGreaterThan(4 * 1024 * 1024);
    const half = Math.floor(encoded.length / 2);
    const phone = fakeApp({ remote });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: true,
      host: 'github.com',
      roomEpochs: ['the-cleared-store'],
    });
    expect((await settle(phone.app)).phase).toBe('synced');
    // Interleaved, as a pass and Save their text running at once send them.
    const piece = (s: string) => [{ n: 0, s }];
    await phone.app.call('recover.part', {
      token: 'pass',
      noteId: id,
      first: true,
      pieces: piece(encoded.slice(0, half)),
    });
    await phone.app.call('recover.part', {
      token: 'save',
      noteId: id,
      first: true,
      pieces: piece(encoded.slice(0, half)),
    });
    const back = (await phone.app.call('recover', {
      token: 'pass',
      noteId: id,
      pieces: piece(encoded.slice(half)),
      folderId: null,
    })) as { status: string; title: string };
    const saved = (await phone.app.call('recover.text', {
      token: 'save',
      noteId: id,
      pieces: piece(encoded.slice(half)),
    })) as { title: string; markdown: string } | null;
    expect(back).toMatchObject({ status: 'recovered', title: 'Long notes (recovered)' });
    expect(saved?.title).toBe('Long notes');
    expect(saved?.markdown).toContain('Line 1 of the long note, kept');
    expect(saved?.markdown).toContain('Line 100000 of the long note, kept');
  });
});

describe('GitHub refuses a private email (GH007, #170 F6)', () => {
  it('says to commit as the no-reply address, set for this notebook in Settings', () => {
    const said = describeFailure(
      new GitTransportError(
        'refused',
        'The host refused the push (rejected_other_reason).',
        'error: GH007: Your push would publish a private email address.',
      ),
      'github.com',
    );
    expect(said.status.phase).toBe('stopped');
    expect(said.status.detail).toContain('(GH007)');
    expect(said.status.detail).toContain('@users.noreply.github.com');
    expect(said.status.detail).toContain(
      'set it as this notebook’s commit email in Settings → Git notebooks',
    );
    // Any other refusal keeps the host's words.
    const other = describeFailure(
      new GitTransportError('protected', 'Protected.', 'GH006: Protected branch update failed'),
      'github.com',
    );
    expect(other.status.detail).toContain('GH006');
    expect(other.status.detail).not.toContain('no-reply');
  });
});

/** A transport whose push takes `ms.push` (the app's JGit over a slow network). */
function slowPush(ms: { push: number }) {
  return (base: MemoryTransport): GitTransport =>
    new Proxy(base, {
      get(target, key, receiver) {
        const value: unknown = Reflect.get(target, key, receiver);
        if (key === 'push') {
          return async (commit: string) => {
            if (ms.push) await new Promise((resolve) => setTimeout(resolve, ms.push));
            return target.push(commit);
          };
        }
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(target)
          : value;
      },
    });
}

/** A note the phone's editor made, sent the way Room sends it. */
async function typed(phone: ReturnType<typeof fakeApp>, id: string, title: string) {
  const doc = new Y.Doc();
  initNote(doc, { id, created: '2026-10-29T10:00:00-05:00', kind: 'note' }, title);
  const sent = await phone.call('batch', {
    notes: [{ id, update: [toBase64(Y.encodeStateAsUpdate(doc))], folderId: null, text: true }],
  });
  expect(sent.ok).toBe(true);
}

async function onBranch(phone: ReturnType<typeof fakeApp>): Promise<string[]> {
  const head = await phone.base.fetch();
  return head ? [...(await phone.base.list(head)).keys()] : [];
}

const SECOND = '01JBNOTE000000000000000002';

describe('leaving the screen, as on the Mac (#174 review: F8 on Android)', () => {
  it('waits up to 10 s for the push in flight, and two asks share one', async () => {
    const remote = new MemoryRemote();
    const ms = { push: 0 };
    const phone = fakeApp({ remote, transport: slowPush(ms) });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: true,
      host: 'github.com',
      label: 'Penmoss for Android (Pixel)',
      front: true,
    });
    await settle(phone.app);
    await typed(phone, NOTE, 'Plan');
    // Slower than the 5 s the phone once gave it, within the 10 s it has now.
    ms.push = 6500;
    const pushing = phone.app.call('sync', { reason: 'now' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await Promise.all([phone.app.call('close'), phone.app.call('close')]);
    expect(phone.cancels.count).toBe(0);
    expect((await onBranch(phone)).some((path) => path.includes(`/${NOTE}/`))).toBe(true);
    await pushing;
  });

  it('a plain pause (the file picker, the share sheet) never stops a push; leaving does, at the limit (#174 delta review)', async () => {
    const remote = new MemoryRemote();
    const ms = { push: 0 };
    const phone = fakeApp({ remote, transport: slowPush(ms) });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: true,
      host: 'github.com',
      label: 'Penmoss for Android (Pixel)',
      front: true,
      closingSyncMs: 300,
    });
    await settle(phone.app);
    await typed(phone, NOTE, 'Plan');
    ms.push = 1200;
    const pushing = phone.app.call('sync', { reason: 'now' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    // Paused, not leaving: past the time limit, the push goes on.
    await phone.app.call('close', { leaving: false });
    expect(phone.cancels.count).toBe(0);
    await pushing;
    expect((await onBranch(phone)).some((path) => path.includes(`/${NOTE}/`))).toBe(true);
    expect(phone.cancels.count).toBe(0);

    // Leaving the screen (or finishing): at the limit, a push with something waiting is stopped.
    await typed(phone, SECOND, 'Later');
    const again = phone.app.call('sync', { reason: 'now' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await phone.app.call('close', { leaving: true });
    expect(phone.cancels.count).toBe(1);
    await again;
  });
});

describe('offline, as on the Mac (#174 review: F9 on Android)', () => {
  function network(online: boolean) {
    const net = { online };
    vi.stubGlobal('navigator', {
      ...globalThis.navigator,
      get onLine() {
        return net.online;
      },
    });
    return net;
  }

  /** The next status the page sends with this phase: its own signal, never a poll. */
  function next(phone: ReturnType<typeof fakeApp>, phase: GitSyncStatus['phase']) {
    return new Promise<GitSyncStatus>((resolve) => {
      const off = phone.app.on('status', (status) => {
        if ((status as GitSyncStatus).phase !== phase) return;
        off();
        resolve(status as GitSyncStatus);
      });
    });
  }

  it('an edit with the network down says Offline at once; Sync now still tries; back, it syncs', async () => {
    const net = network(true);
    try {
      const remote = new MemoryRemote();
      const phone = fakeApp({ remote });
      await phone.app.call('open', {
        notebookId: NOTEBOOK,
        name: 'Work',
        create: true,
        host: 'github.com',
        label: 'Penmoss for Android (Pixel)',
        front: true,
        onlineSettleMs: 100,
        // Only the network coming back syncs here, never the push after edits.
        pushDelayS: 3600,
      });
      await settle(phone.app);
      net.online = false;
      window.dispatchEvent(new Event('offline'));
      // At once: the page sends the status while it takes the edit, before it answers it, so it
      // is here by the time the answer is (#170 F9), however slow the machine.
      await typed(phone, NOTE, 'Offline');
      expect(phone.statuses.at(-1)?.phase).toBe('offline');
      expect(phone.statuses.at(-1)?.pending).toContain(NOTE);
      // Sync now is the person's: tried whatever the network says.
      const tried = await settle(phone.app);
      expect(tried.phase).toBe('synced');
      await typed(phone, SECOND, 'Offline again');
      expect(phone.statuses.at(-1)?.phase).toBe('offline');
      // Back, it syncs once the network has stayed up a moment (onlineSettleMs).
      const synced = next(phone, 'synced');
      net.online = true;
      window.dispatchEvent(new Event('online'));
      expect((await synced).pending).not.toContain(SECOND);
      expect((await onBranch(phone)).some((path) => path.includes(`/${SECOND}/`))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('Sync now pressed while a sync runs runs after it as a Sync now, never ending on Offline (#174 delta review)', async () => {
    const net = network(true);
    try {
      const remote = new MemoryRemote();
      const ms = { push: 0 };
      const phone = fakeApp({ remote, transport: slowPush(ms) });
      await phone.app.call('open', {
        notebookId: NOTEBOOK,
        name: 'Work',
        create: true,
        host: 'github.com',
        label: 'Penmoss for Android (Pixel)',
        front: true,
      });
      await settle(phone.app);
      await typed(phone, NOTE, 'Plan');
      ms.push = 300;
      const first = phone.app.call('sync', { reason: 'now' });
      await new Promise((resolve) => setTimeout(resolve, 50));
      // The WebView now says offline (it may be wrong), and the person taps Sync now again.
      net.online = false;
      const before = phone.statuses.length;
      const second = phone.app.call('sync', { reason: 'now' });
      await Promise.all([first, second]);
      await new Promise((resolve) => setTimeout(resolve, 200));
      const after = phone.statuses.slice(before).map((status) => status.phase);
      expect(after).not.toContain('offline');
      expect(after.filter((phase) => phase === 'syncing').length).toBeGreaterThan(0);
      expect(phone.statuses.at(-1)?.phase).toBe('synced');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a repository on the phone never waits for the network', async () => {
    network(false);
    try {
      const remote = new MemoryRemote();
      const phone = fakeApp({ remote });
      await phone.app.call('open', {
        notebookId: NOTEBOOK,
        name: 'Work',
        create: true,
        host: 'this phone',
        label: 'Penmoss for Android (Pixel)',
        front: true,
      });
      await vi.waitFor(() => expect(phone.statuses.at(-1)?.phase).toBe('synced'));
      await typed(phone, NOTE, 'Local');
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(phone.statuses.at(-1)?.phase).not.toBe('offline');
      await phone.app.call('close');
      expect((await onBranch(phone)).some((path) => path.includes(`/${NOTE}/`))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('the sync cadence (A1013)', () => {
  /** Runs `promise` to its end under fake timers, a millisecond at a time. */
  async function drive<T>(promise: Promise<T>): Promise<T> {
    let done = false;
    void promise.then(
      () => (done = true),
      () => (done = true),
    );
    while (!done) await vi.advanceTimersByTimeAsync(1);
    return promise;
  }

  it('pushes 12 s after the last edit settles and pulls every minute while visible, never while hidden', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    const reasons: Array<{ reason: string; at: number }> = [];
    const started = Date.now();
    const spy = vi.spyOn(AndroidGitHost.prototype, 'syncNow').mockImplementation(function (
      reason = 'now',
    ) {
      reasons.push({ reason, at: Date.now() - started });
      return Promise.resolve();
    });
    try {
      const phone = fakeApp({ remote: new MemoryRemote() });
      // The app's defaults: the page is opened with no cadence of its own.
      await drive(
        phone.app.call('open', {
          notebookId: NOTEBOOK,
          name: 'Work',
          create: true,
          host: 'github.com',
          label: 'Penmoss for Android (Pixel)',
          front: true,
        }),
      );
      const pulls = () => reasons.filter((each) => each.reason === 'pull').length;
      const pushes = () => reasons.filter((each) => each.reason === 'push');
      reasons.length = 0;

      // Edits: the push waits for them to settle, 12 s after the last.
      await drive(typed(phone, NOTE, 'Plan'));
      await vi.advanceTimersByTimeAsync(5_000);
      await drive(typed(phone, SECOND, 'Later'));
      const lastEdit = Date.now() - started;
      await vi.advanceTimersByTimeAsync(11_800);
      expect(pushes()).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(400);
      expect(pushes()).toHaveLength(1);
      expect(Math.abs(pushes()[0]!.at - (lastEdit + 12_000))).toBeLessThan(300);

      // Visible: a pull every 60 s.
      const before = pulls();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(pulls() - before).toBe(2);

      // Hidden: none.
      await drive(phone.app.call('front', { front: false }));
      const hidden = pulls();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(pulls()).toBe(hidden);

      // Visible again: a pull at once (focus), then every minute.
      await drive(phone.app.call('front', { front: true }));
      expect(pulls()).toBe(hidden + 1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(pulls()).toBe(hidden + 2);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('the device settings in the Journal notebook (A1014)', () => {
  it('a setting changed on the phone is the Mac’s device/<key>, and the Mac’s reaches the phone’s tree', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Journal',
      create: true,
      host: 'github.com',
      label: 'Penmoss for Android (Pixel)',
      front: true,
    });
    await settle(phone.app);

    // The phone's Settings and Quick Access, with no account: the JSON values as they are.
    const pins = [NOTE, SECOND];
    const changed = await phone.call('changeDeviceSettings', {
      set: { 'capture.destination': 'inbox', 'quickAccess.notes': pins, 'editor.fontSize': 17 },
    });
    expect(changed.ok).toBe(true);
    expect(changed.json?.['device']).toEqual({
      'capture.destination': 'inbox',
      'quickAccess.notes': pins,
      'editor.fontSize': 17,
    });
    await settle(phone.app);

    // The Mac (its WorkspaceService writes `setSetting(doc, 'device', key, value)`) reads them.
    const mac = await GitNotebookEngine.open({
      transport: new MemoryTransport({
        remote,
        branch: 'main',
        root: '',
        author: { name: 'Mac', email: 'mac@example.invalid' },
      }),
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'device', label: 'Penmoss for Mac' },
    });
    await mac.sync();
    expect(readSettings(mac.replica.workspace, 'device')).toEqual({
      'capture.destination': 'inbox',
      'quickAccess.notes': pins,
      'editor.fontSize': 17,
    });
    // Nothing of the notebook's own map was touched.
    expect(readSettings(mac.replica.workspace, 'notebook')['theme.mode']).toBeUndefined();

    // The Mac unpins one and picks a theme; the phone's next pull and tree have them.
    setSetting(mac.replica.workspace, 'device', 'quickAccess.notes', [SECOND]);
    setSetting(mac.replica.workspace, 'device', 'theme.id', 'nord');
    await mac.sync();
    await settle(phone.app);
    const tree = await phone.call('tree');
    expect(tree.json?.['device']).toEqual({
      'capture.destination': 'inbox',
      'quickAccess.notes': [SECOND],
      'editor.fontSize': 17,
      'theme.id': 'nord',
    });
    // The Mac's shared theme shows while the phones have no copy of their own (A1605); a null
    // puts the phones back to the default, and the read route says the same.
    await phone.call('changeDeviceSettings', { set: { 'theme.id': null } });
    const read = await phone.call('deviceSettings');
    expect(read.json?.['device']).not.toHaveProperty('theme.id');
  });

  it('keeps one copy of the device settings for every Mac and phone, the Macs’ old shortcuts showing until one is changed (A1741)', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Journal',
      create: true,
      host: 'github.com',
      label: 'Penmoss for Android (Pixel)',
      front: true,
    });
    await settle(phone.app);
    const mac = await GitNotebookEngine.open({
      transport: new MemoryTransport({
        remote,
        branch: 'main',
        root: '',
        author: { name: 'Mac', email: 'mac@example.invalid' },
      }),
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'device', label: 'Penmoss for Mac' },
    });
    await mac.sync();
    // The shared map, and the shortcuts the Macs and the phones kept apart before A1741.
    setSetting(mac.replica.workspace, 'device', 'theme.id', 'nord');
    setSetting(mac.replica.workspace, 'device', 'keys.app.search', ['Mod+F']);
    setSetting(mac.replica.workspace, 'desktop', 'keys.app.search', ['Mod+K']);
    setSetting(mac.replica.workspace, 'mobile', 'keys.app.search', ['Mod+J']);
    setSetting(mac.replica.workspace, 'mobile', 'keys.app.quickOpen', ['Mod+P']);
    setSetting(mac.replica.workspace, 'mobile', 'theme.id', 'paper');
    await mac.sync();
    await settle(phone.app);

    // One copy: the Macs' old shortcut wins over the phones' and the shared one, and the phones'
    // old look is not read.
    const before = await phone.call('deviceSettings');
    expect(before.json?.['device']).toEqual({
      'theme.id': 'nord',
      'keys.app.search': ['Mod+K'],
      'keys.app.quickOpen': ['Mod+P'],
    });
    expect(mergedSettings(mac.replica.workspace)['keys.app.search']).toEqual(['Mod+K']);

    // Changing a shortcut on the phone changes it everywhere and clears the old copies.
    const changed = await phone.call('changeDeviceSettings', {
      set: { 'keys.app.search': ['Mod+L'], 'quickAccess.notes': [NOTE] },
    });
    expect(changed.json?.['device']).toEqual({
      'theme.id': 'nord',
      'keys.app.search': ['Mod+L'],
      'keys.app.quickOpen': ['Mod+P'],
      'quickAccess.notes': [NOTE],
    });
    await settle(phone.app);
    await mac.sync();
    const onMac = mergedSettings(mac.replica.workspace);
    expect(onMac['keys.app.search']).toEqual(['Mod+L']);
    expect(onMac['quickAccess.notes']).toEqual([NOTE]);
    expect(readSettings(mac.replica.workspace, 'desktop')).toEqual({});
    expect(readSettings(mac.replica.workspace, 'mobile')).toEqual({
      'keys.app.quickOpen': ['Mod+P'],
      'theme.id': 'paper',
    });

    // Back to the default is back to the default on every device.
    await phone.call('changeDeviceSettings', { set: { 'keys.app.quickOpen': null } });
    const read = await phone.call('deviceSettings');
    expect(read.json?.['device']).not.toHaveProperty('keys.app.quickOpen');
    await settle(phone.app);
    await mac.sync();
    expect(mergedSettings(mac.replica.workspace)).not.toHaveProperty('keys.app.quickOpen');
  });

  /**
   * Architecture review A12: `contract/settings-v1.json`'s request and 409 are this page's, so
   * Kotlin's `SettingsContractTest`, which sends the one and reads the other, holds to what the
   * page takes and answers, not to the deleted server's.
   */
  it('takes the settings contract’s change and answers it sent again with the contract’s 409', async () => {
    const phone = fakeApp({ remote: new MemoryRemote() });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: true,
      host: 'github.com',
    });
    await settle(phone.app);
    const { request, conflict } = settingsContract;
    // What the request's base says the notebook held.
    const before = await phone.call('putSettings', {
      set: { 'template.daily': request.base['template.daily'] },
      base: { 'template.daily': null },
    });
    expect(before.ok).toBe(true);
    const taken = await phone.call('putSettings', request);
    expect(taken.ok).toBe(true);
    expect(taken.json).toMatchObject({ changed: true });
    const refused = await phone.call('putSettings', request);
    expect(refused.ok).toBe(false);
    expect(refused.json).toEqual(conflict.body);
  });

  it('keeps the notebook’s own settings chosen on the phone, and sends each back in the tree (PEN-311 item 4)', async () => {
    const phone = fakeApp({ remote: new MemoryRemote() });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: true,
      host: 'github.com',
    });
    await settle(phone.app);
    const own = {
      'badge.glyph': { kind: 'icon', value: 'lucide:book' },
      'badge.color': 'teal',
      'icon.tag.garden': 'lucide:leaf',
      'template.folder': FOLDER,
      [`template.for.${FOLDER}`]: NOTE,
      'graph.view': '{"query":"path:Garden"}',
      'plugin.app.penmoss.dates': '{"format":"iso"}',
    };
    const set = await phone.call('putSettings', {
      set: own,
      base: Object.fromEntries(Object.keys(own).map((key) => [key, null])),
    });
    expect(set).toMatchObject({ ok: true });
    // Every one comes back in the tree (A2059): the phone keeps what the tree says and no more.
    const tree = (await phone.call('tree')).json as { settings: Record<string, unknown> };
    expect(tree.settings).toMatchObject(own);
  });

  it('keeps the notebook’s own settings out, and agents’ settings route still refuses the device’s', async () => {
    const phone = fakeApp({ remote: new MemoryRemote() });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Journal',
      create: true,
      host: 'github.com',
      label: 'Penmoss for Android (Pixel)',
      front: true,
    });
    await settle(phone.app);
    const own = await phone.call('changeDeviceSettings', {
      set: { timeZone: 'Europe/Paris' },
    });
    expect(own.code).toBe('setting_not_allowed');
    expect(await phone.call('changeDeviceSettings', { set: {} })).toMatchObject({
      ok: false,
      code: 'invalid_request',
    });
    // The CLI's local notes API (what agents use) never writes a device setting.
    const agents = await phone.call('putSettings', {
      set: { 'theme.mode': 'dark' },
      base: { 'theme.mode': null },
    });
    expect(agents.ok).toBe(false);
    expect(agents.code).toBe('setting_not_allowed');
  });
});

describe('Send to…’s sessions from the WorkspaceDoc (T60, A1060, A1076)', () => {
  it('lists the sessions an agent’s channel wrote: offered ones first, running before them, and says once a sync landed', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', {
      notebookId: NOTEBOOK,
      name: 'Work',
      create: true,
      host: 'github.com',
    });
    await settle(phone.app);

    // Claude Code's clone, an agent writer, as `penmoss mcp --channel` writes its entries.
    const agent = await GitNotebookEngine.open({
      transport: new MemoryTransport({
        remote,
        branch: 'main',
        root: '',
        author: { name: 'Claude', email: 'claude@example.invalid' },
      }),
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'agent', label: 'Claude Code' },
    });
    await agent.sync();
    const writer = agent.writer!.id;
    const now = Date.now();
    const entry = async (name: string, lastSeen: number) => ({
      key: await sessionKey(writer, name),
      writer,
      label: `Claude Code · ${name}`,
      name: `mac:/src/${name}`,
      host: 'mac',
      lastSeen,
    });
    const idle = await entry('idle', now - 5 * 60 * 60_000);
    const live = await entry('live', now - 60_000);
    const old = await entry('old', now - 8 * 24 * 60 * 60_000);
    for (const each of [old, idle, live]) recordAgentSession(agent.replica.workspace, each);
    await agent.sync();
    await settle(phone.app);

    const listed = await phone.call('agentSessions');
    expect(listed.ok).toBe(true);
    expect(listed.json?.['synced']).toBe(true);
    const sessions = listed.json?.['sessions'] as Array<Record<string, unknown>>;
    expect(sessions.map((each) => [each['key'], each['active'], each['offered']])).toEqual([
      [live.key, true, true],
      [idle.key, false, true],
      [old.key, false, false],
    ]);
    expect(sessions[0]).toMatchObject({
      writer,
      label: 'Claude Code · live',
      name: 'mac:/src/live',
      host: 'mac',
      lastSeen: live.lastSeen,
    });

    // A page opened afresh whose first sync has not landed says so: the app fails nothing yet.
    const cold = fakeApp({
      remote,
      transport: (base) =>
        Object.assign(Object.create(base) as MemoryTransport, {
          fetch: () => new Promise<string | null>(() => undefined),
        }),
    });
    await cold.app.call('open', { notebookId: NOTEBOOK, name: 'Work', host: 'github.com' });
    const early = await cold.call('agentSessions');
    expect(early.ok).toBe(true);
    expect(early.json).toMatchObject({ synced: false, sessions: [] });
    await cold.app.call('stop');
    await phone.app.call('stop');
  });
});

describe('a base’s rows on the engine page (PEN-268)', () => {
  it('runs a view with the same engine as every client, paged, and refuses a note', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    const notes = ['Dune', 'Piranesi', 'Overstory'].map((title, i) => {
      const doc = new Y.Doc();
      const id = `01JBOOK${i}AAAAAAAAAAAAAAAAAA`;
      initNote(doc, { id, created: '2026-10-29T10:00:00-05:00', kind: 'note' }, title);
      setProperty(doc, 'rating', 5 - i);
      return { id, update: [toBase64(Y.encodeStateAsUpdate(doc))], folderId: null };
    });
    await phone.call('batch', { notes });
    const made = await phone.call('createBase', { folderId: null });
    const baseId = made.json?.['id'] as string;
    const rows = await phone.call('queryBase', { id: baseId, offset: 1, limit: 1 });
    expect(rows.ok).toBe(true);
    expect(rows.json).toMatchObject({
      view: { name: 'Table', type: 'table' },
      columns: [{ id: 'file.name', label: 'Name' }],
      total: 3,
      offset: 1,
      next: 2,
      rows: [{ id: notes[2]!.id, values: { 'file.name': 'Overstory.md' } }],
    });
    const refused = await phone.call('queryBase', { id: notes[0]!.id });
    expect((refused.json?.['error'] as { code: string }).code).toBe('not_a_base');
    // A page's data calls (PEN-297 T7), in @penmoss/plugins' PageData shapes.
    const page = (method: string, params: unknown) => phone.call('pageData', { method, params });
    expect((await page('bases.query', { base: baseId })).json).toMatchObject({
      id: baseId,
      view: { name: 'Table', type: 'table' },
      columns: [{ id: 'file.name', name: 'Name' }],
      total: 3,
      rows: expect.arrayContaining([
        expect.objectContaining({ id: notes[0]!.id, title: 'Dune' }),
      ]) as unknown,
    });
    expect((await page('notes.read', { id: notes[1]!.id })).json).toMatchObject({
      id: notes[1]!.id,
      title: 'Piranesi',
      markdown: expect.stringContaining('Piranesi') as string,
    });
    const found = (await page('notes.search', { query: 'Overstory' })).json as unknown as Array<{
      id: string;
    }>;
    expect(found.map((hit) => hit.id)).toEqual([notes[2]!.id]);
    expect(Array.isArray((await page('tags.list', {})).json)).toBe(true);
    expect((await page('notes.write', {})).code).toBe('invalid_request');
    expect((await page('bases.query', {})).code).toBe('invalid_request');
  });
});

describe('Guided New Base on the engine page (PEN-274)', () => {
  it('gives the steps’ facts for a source, and makes the base the steps chose', async () => {
    const phone = fakeApp({ remote: new MemoryRemote() });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    await phone.call('createFolder', { id: FOLDER, name: 'Reading', parentId: null });
    await phone.call('setPropertySchema', {
      name: 'status',
      type: 'select',
      options: [
        { value: 'To Read', colour: 'blue' },
        { value: 'Reading', colour: 'ochre' },
        { value: 'Finished', colour: 'moss' },
      ],
    });
    const books: [string, string, string | null][] = [
      ['Dune', 'Reading', FOLDER],
      ['Piranesi', 'Finished', FOLDER],
      ['Roadmap', '', null],
    ];
    const notes = books.map(([title, status, folderId], i) => {
      const doc = new Y.Doc();
      const id = `01JBOOK${i}AAAAAAAAAAAAAAAAAA`;
      initNote(doc, { id, created: '2026-10-29T10:00:00-05:00', kind: 'note' }, title);
      if (status) setProperty(doc, 'status', status);
      return { id, update: [toBase64(Y.encodeStateAsUpdate(doc))], folderId };
    });
    await phone.call('batch', { notes });

    expect((await phone.call('guideNewBase', { source: { kind: 'tag' } })).code).toBe(
      'invalid_request',
    );
    const guide = await phone.call('guideNewBase', { source: { kind: 'folder', path: 'Reading' } });
    expect(guide.ok).toBe(true);
    expect(guide.json).toMatchObject({
      total: 3,
      folders: [{ path: 'Reading', count: 2 }],
      tags: [],
      count: 2,
      properties: [{ id: 'status', type: 'select', kind: 'Select', count: 2 }],
      lanes: [
        { id: 'status', label: 'status', values: ['Reading', 'Finished'] },
        { id: 'file.folder', label: 'Folder', values: ['Reading'] },
      ],
      picture: 'none',
      name: 'Reading',
      sourceWords: 'In Reading (2 notes)',
      layouts: [
        { type: 'table', label: 'Table' },
        { type: 'kanban', label: 'Board' },
        { type: 'cards', label: 'Cards' },
      ],
    });
    const words = await phone.call('guideNewBase', {
      source: { kind: 'folder', path: 'Reading' },
      choice: {
        source: { kind: 'folder', path: 'Reading' },
        properties: [],
        layout: 'kanban',
        lanes: 'status',
      },
    });
    expect(words.json?.['layoutWords']).toBe('Board, lanes from status');
    // The answers as the phone decodes and draws them (NewBaseSheetTest): a contract.
    const guides = { folder: guide.json, words: words.json };
    writeContract(resolvePath(process.cwd(), '../contract/new-base-v1.json'), guides);
    expect(guides).toEqual(newBaseContract);

    const bad = await phone.call('createBase', { folderId: FOLDER, choice: { layout: 'kanban' } });
    expect(bad.code).toBe('invalid_request');
    const made = await phone.call('createBase', {
      folderId: FOLDER,
      title: 'Reading Board',
      choice: {
        source: { kind: 'folder', path: 'Reading' },
        properties: ['status'],
        layout: 'kanban',
        lanes: 'status',
      },
    });
    expect(made.ok).toBe(true);
    const id = made.json!['id'] as string;
    const rows = await phone.call('queryBase', { id });
    expect(rows.json).toMatchObject({
      view: { name: 'Board', type: 'kanban' },
      total: 2,
    });
    const changes = (await phone.call('changes', { since: 0 })).json as {
      notes: Array<{ id: string; title: string; kind?: string }>;
    };
    expect(changes.notes).toContainEqual(
      expect.objectContaining({ id, title: 'Reading Board', kind: 'base' }),
    );
  });
});

describe('a base’s screen and its changes on the engine page (PEN-271)', () => {
  it('draws a Board and Cards, and makes every change the phone’s sheets make', async () => {
    const remote = new MemoryRemote();
    const phone = fakeApp({ remote });
    await phone.app.call('open', { notebookId: NOTEBOOK, name: 'Work', create: true });
    await settle(phone.app);
    const schema = await phone.call('setPropertySchema', {
      name: 'status',
      type: 'select',
      options: [
        { value: 'To Read', colour: 'blue' },
        { value: 'Reading', colour: 'ochre' },
        { value: 'Finished', colour: 'moss' },
      ],
    });
    expect(schema.ok).toBe(true);
    const books: [string, string, number, string][] = [
      ['Dune', 'Reading', 5, '#b8862b'],
      ['Piranesi', 'Finished', 4, ''],
      ['Overstory', 'To Read', 3, ''],
    ];
    const notes = books.map(([title, status, rating, cover], i) => {
      const doc = new Y.Doc();
      const id = `01JBOOK${i}AAAAAAAAAAAAAAAAAA`;
      initNote(doc, { id, created: '2026-10-29T10:00:00-05:00', kind: 'note' }, title);
      setProperty(doc, 'status', status);
      setProperty(doc, 'rating', rating);
      if (cover) setProperty(doc, 'cover', cover);
      return { id, update: [toBase64(Y.encodeStateAsUpdate(doc))], folderId: null };
    });
    const [dune, piranesi] = [notes[0]!.id, notes[1]!.id];
    await phone.call('batch', { notes });
    const id = (await phone.call('createBase', { folderId: null })).json?.['id'] as string;
    const change = async (body: Record<string, unknown>) =>
      phone.call('changeBase', { id, change: body });

    // Its comment threads (PEN-311 item 11): on the base as a whole, listed as the sheet reads them.
    expect((await phone.call('baseThreads', { id })).json).toEqual({ open: 0, threads: [] });
    const commented = await phone.call('changeBaseComments', {
      id,
      change: { op: 'create', body: 'Add a Rating column' },
    });
    expect(commented.ok).toBe(true);
    const listed = commented.json as { open: number; threads: Array<Record<string, unknown>> };
    expect(listed.open).toBe(1);
    expect(listed.threads[0]).toMatchObject({ kind: 'note', status: 'open', quote: '' });
    const threadId = listed.threads[0]!['id'] as string;
    await phone.call('changeBaseComments', {
      id,
      change: { op: 'status', threadId, status: 'resolved' },
    });
    expect((await phone.call('baseThreads', { id })).json?.['open']).toBe(0);

    expect(
      (
        await change({
          op: 'setView',
          view: 'Table',
          key: 'order',
          value: ['file.name', 'status', 'rating'],
        })
      ).ok,
    ).toBe(true);
    // A new Board's lanes come from the first Select among the columns.
    const added = await change({ op: 'addView', name: 'By Status', layout: 'kanban' });
    expect(added.json?.['view']).toEqual(expect.any(String));
    const clash = await change({ op: 'addView', name: 'by status', layout: 'table' });
    expect((clash.json?.['error'] as { code: string }).code).toBe('invalid_change');

    const board = (await phone.call('baseScreen', { id, view: 'By Status' })).json!;
    expect(board['laneKind']).toBe('property');
    expect(
      (board['lanes'] as { label: string; count: number }[]).map((l) => [l.label, l.count]),
    ).toEqual([
      ['To Read', 1],
      ['Reading', 1],
      ['Finished', 1],
      ['', 0],
    ]);
    expect(board['titles']).toMatchObject({ [dune]: 'Dune' });
    expect(board['properties']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'status',
          kind: 'select',
          sourceName: 'Select',
          directions: ['Options’ Order', 'Reverse Order'],
        }),
        expect.objectContaining({
          id: 'rating',
          kind: 'number',
          directions: ['Low to High', 'High to Low'],
        }),
      ]),
    );
    expect(board['newNote']).toEqual({ folderId: null, name: 'the top level', automatic: true });

    // Moving a card sets its property; New Note in a lane holds the lane's value.
    await phone.call('moveBaseCard', { id, view: 'By Status', note: dune, lane: 'Finished' });
    const made = await phone.call('newNoteInBase', { id, view: 'By Status', lane: 'Reading' });
    expect(made.json).toMatchObject({ folderId: null, name: 'the top level' });
    const moved = (await phone.call('baseScreen', { id, view: 'By Status' })).json!;
    const lanes = moved['lanes'] as { label: string; rows: string[] }[];
    expect(lanes.find((l) => l.label === 'Finished')!.rows).toEqual(
      expect.arrayContaining([dune, piranesi]),
    );
    expect(lanes.find((l) => l.label === 'Reading')!.rows).toEqual([made.json?.['id']]);

    // A cell, a header's sort, a view's filter as the builder writes it.
    await phone.call('setBaseCell', { note: piranesi, name: 'rating', value: 1 });
    await change({ op: 'sortColumn', view: 'Table', property: 'rating' });
    await change({
      op: 'setFilter',
      scope: 'view',
      view: 'Table',
      tree: {
        kind: 'group',
        mode: 'all',
        items: [{ kind: 'condition', property: 'rating', op: 'atMost', value: 4 }],
      },
    });
    const table = (await phone.call('baseScreen', { id, view: 'Table' })).json!;
    expect((table['rows'] as { id: string }[]).map((row) => row.id)).toEqual([
      piranesi,
      notes[2]!.id,
    ]);
    expect((table['filters'] as { viewText: string }).viewText).toBe('rating <= 4');
    expect(table['definition']).toMatchObject({
      views: [{ sort: [{ property: 'rating', direction: 'ASC' }] }, {}],
    });

    // Cards with a colour picture from a property.
    await change({ op: 'addView', name: 'Covers', layout: 'cards' });
    await change({ op: 'setSetting', view: 'Covers', key: 'image', value: 'cover' });
    const cards = (await phone.call('baseScreen', { id, view: 'Covers' })).json!;
    expect(cards['pictures']).toEqual({ [dune]: { kind: 'colour', colour: '#b8862b' } });

    // A List (PEN-376), numbered, with its properties on the line.
    await change({ op: 'addView', name: 'Reading List', layout: 'list' });
    await change({ op: 'setSetting', view: 'Reading List', key: 'markers', value: 'number' });
    const list = (await phone.call('baseScreen', { id, view: 'Reading List' })).json!;
    expect(list['view']).toMatchObject({ name: 'Reading List', type: 'list' });

    // The screens as the phone decodes and draws them (BaseScreenTest): a contract, with the
    // base's and views' made-up ids named instead, so the Kotlin side reads what this page writes.
    const views = (list['definition'] as { views: { id: string; name: string }[] }).views;
    let text = JSON.stringify({ table, board, cards, list });
    for (const [from, to] of [
      [id, 'BASE'],
      [String(made.json?.['id']), 'NEWNOTE'],
      ...views.map((view) => [view.id, `view-${view.name.toLowerCase().replace(/\s+/g, '-')}`]),
    ] as [string, string][]) {
      text = text.split(from).join(to);
    }
    const screens = JSON.parse(text) as unknown;
    writeContract(resolvePath(process.cwd(), '../contract/base-screen-v1.json'), screens);
    expect(screens).toEqual(baseScreenContract);

    // Results, Add Formula's check, views renamed, duplicated and deleted, the base renamed.
    const copied = await phone.call('exportBase', { id, view: 'Table', format: 'markdown' });
    expect(copied.json?.['text']).toBe(
      '| Name | status | rating |\n| --- | --- | --- |\n| Piranesi | Finished | 1 |\n| Overstory | To Read | 3 |',
    );
    const check = await phone.call('checkBaseFormula', {
      id,
      view: 'Table',
      name: 'double',
      expression: 'rating * 2',
    });
    expect(check.json).toEqual({ ok: true, message: 'A number. On Piranesi: “2”.' });
    await change({ op: 'duplicateView', view: 'Covers' });
    await change({ op: 'renameView', view: 'Covers Copy', name: 'Shelf' });
    await change({ op: 'deleteView', view: 'Covers' });
    await change({ op: 'renameBase', title: 'Reading' });
    const after = (await phone.call('baseScreen', { id })).json!;
    expect(after['base']).toMatchObject({ title: 'Reading' });
    expect((after['definition'] as { views: { name: string }[] }).views.map((v) => v.name)).toEqual(
      ['Table', 'By Status', 'Shelf', 'Reading List'],
    );
    await phone.app.call('stop');
  });
});

describe('History over the bridge (A1789)', () => {
  it('reads one note’s directory at many commits as the transport behind it does', async () => {
    const remote = new MemoryRemote();
    const base = new MemoryTransport({
      remote,
      branch: 'main',
      root: '',
      author: { name: 'Ryan on the Pixel', email: 'ryan@example.invalid' },
      clock: () => Date.UTC(2026, 9, 29, 15),
    });
    const dir = '.penmoss/notes/01JNOTE0000000000000000000/';
    const commits: string[] = [];
    let head: string | null = null;
    for (let i = 1; i <= 3; i++) {
      head = await base.commit(
        head,
        new Map<string, Uint8Array>([
          [`${dir}w.yjs`, new Uint8Array(i).fill(i)],
          ['.penmoss/notes/01JOTHER000000000000000000/w.yjs', new Uint8Array([i])],
        ]),
        `commit ${i}`,
      );
      await base.push(head!);
      commits.push(head!);
    }
    const [appPort, pagePort] = pipe();
    const app = new Channel(appPort, blobOps(base));
    const page = new Channel(pagePort, {});
    const bridge = new BridgeTransport(page, '');
    const got = await bridge.readDir(commits, dir);
    const want = await base.readDir(commits, dir);
    expect(got.files).toEqual(want.files);
    expect(got.blobs).toEqual(want.blobs);
    void app;
  });
});
