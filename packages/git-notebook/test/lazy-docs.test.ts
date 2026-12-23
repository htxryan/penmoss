/**
 * Notes decoded only when read or changed (A1792): a device opens and syncs a notebook from each
 * note's stored summary, and decodes a note's doc only when something reads or changes it. A
 * summary that does not match its stored doc (stale, of another version, damaged) is never used,
 * and whatever the summaries say, a sync pushes exactly what it pushes with every doc decoded.
 */
import { readTitle, setTitle } from '@penmoss/model/note';
import { NOTE_ROOT } from '@penmoss/model/replica';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_META,
  MemoryStorage,
  NotebookReplica,
  SUMMARY_VERSION,
  type NotebookSnapshot,
} from '../src';
import { summarise } from '../src/summaries';
import { GIT_ORIGIN } from '../src/yjs';
import { testNotebook, type TestClone } from './support/notebooks';

/** A copy of `storage` as an older Penmoss left it: the docs, and no summaries. */
function withoutSummaries(storage: MemoryStorage): MemoryStorage {
  const out = storage.copy();
  out.snapshot = { ...out.snapshot!, summaries: new Map() };
  return out;
}

/** A copy of `storage` with one note's stored summary replaced by `summary`. */
function withSummary(storage: MemoryStorage, id: string, summary: unknown): MemoryStorage {
  const out = storage.copy();
  const summaries = new Map(out.snapshot!.summaries);
  summaries.set(id, summary);
  out.snapshot = { ...out.snapshot!, summaries };
  return out;
}

function append(clone: TestClone, id: string, text: string): void {
  const doc = clone.engine.replica.note(id)!;
  doc.transact(() => {
    const p = new Y.Node('paragraph');
    doc.get(NOTE_ROOT).insert(doc.get(NOTE_ROOT).length, [p]);
    p.insert(0, text);
  });
}

/** A notebook of `count` notes in two folders, every third linking to the next note, synced. */
async function seeded(count = 24) {
  const nb = testNotebook();
  const a = await nb.open('A', { create: true });
  const folders = [
    a.ops.createFolder({ name: 'Work', parentId: null }),
    a.ops.createFolder({ name: 'Home', parentId: null }),
  ];
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    ids.push(
      a.ops.createNote({
        title: `Note ${i}`,
        markdown: `Body of note ${i}.`,
        folderId: folders[i % 2]!,
      }),
    );
  }
  // Links by id, as the editor writes them.
  for (let i = 0; i + 1 < count; i += 3) {
    const doc = a.engine.replica.note(ids[i]!)!;
    doc.transact(() => {
      const p = new Y.Node('paragraph');
      const link = new Y.Node('wikilink');
      doc.get(NOTE_ROOT).insert(doc.get(NOTE_ROOT).length, [p]);
      p.insert(0, [link]);
      link.setAttr('noteId', ids[i + 1]!);
      link.setAttr('target', `Note ${i + 1}`);
    });
  }
  await a.engine.sync();
  await a.engine.save();
  return { nb, a, ids, folders };
}

describe('a summary’s links', () => {
  it('names the notes linked by id, and the titles that name no note once each', () => {
    const doc = new Y.Doc();
    const root = doc.get(NOTE_ROOT);
    const add = (name: 'wikilink' | 'embed', attrs: Record<string, string | null>) => {
      const node = new Y.Node(name);
      if (name === 'embed') {
        root.insert(root.length, [node]);
      } else {
        const p = new Y.Node('paragraph');
        root.insert(root.length, [p]);
        p.insert(0, [node]);
      }
      for (const [key, value] of Object.entries(attrs)) node.setAttr(key, value);
    };
    add('wikilink', { noteId: 'n1', target: 'Plan' });
    add('wikilink', { noteId: null, target: ' Trip to Rome ', heading: 'Day 1', alias: 'Rome' });
    add('wikilink', { noteId: null, target: 'trip to rome' });
    add('embed', { noteId: null, target: 'Packing' });
    add('wikilink', { noteId: null, target: '' });
    const read = summarise(doc);
    expect(read.links).toEqual(['n1']);
    expect(read.unresolved).toEqual(['Trip to Rome', 'Packing']);
  });
});

describe('notes decoded only when read or changed', () => {
  it('opens and syncs with nothing new without decoding a note', async () => {
    const { nb, a } = await seeded();
    const before = nb.head();
    const files = nb.rendered();
    const again = await nb.open('A', { storage: a.storage, secrets: a.secrets });
    expect(again.engine.replica.decodedCount).toBe(0);
    await again.engine.sync();
    await again.engine.save();
    expect(again.engine.replica.decodedCount).toBe(0);
    expect(nb.head()).toBe(before);
    expect(nb.rendered()).toEqual(files);
  });

  it('decodes only the notes an edit touches, and renders the notes linking to it', async () => {
    const { nb, a, ids } = await seeded();
    const again = await nb.open('A', { storage: a.storage, secrets: a.secrets });
    // Note 1 is linked from note 0: its new title is written into note 0's file too.
    setTitle(again.engine.replica.note(ids[1]!)!, 'Renamed one');
    await again.engine.sync();
    const files = nb.rendered();
    const linker = [...files].find(([path]) => path.startsWith('Work/Note 0'))!;
    expect(linker[1]).toContain('Renamed one');
    expect([...files.keys()]).toContain('Home/Renamed one.md');
    // The renamed note, the note linking to it (rendered again), and nothing else.
    expect(again.engine.replica.decodedCount).toBe(2);
  });

  it('after an update to Penmoss (no summaries stored) decodes every note once, then none', async () => {
    const { nb, a, ids } = await seeded();
    const files = nb.rendered();
    const upgraded = await nb.open('A', {
      storage: withoutSummaries(a.storage),
      secrets: a.secrets,
    });
    expect(upgraded.engine.replica.decodedCount).toBe(0);
    await upgraded.engine.sync();
    expect(upgraded.engine.replica.decodedCount).toBe(ids.length);
    await upgraded.engine.save();
    expect(nb.rendered()).toEqual(files);
    expect(upgraded.storage.snapshot!.summaries!.size).toBe(ids.length);
    const next = await nb.open('A', { storage: upgraded.storage, secrets: a.secrets });
    await next.engine.sync();
    expect(next.engine.replica.decodedCount).toBe(0);
  });

  it('never uses a summary that does not match its stored doc', async () => {
    const { nb, a, ids } = await seeded();
    const id = ids[4]!;
    const stale = a.storage.snapshot!.summaries!.get(id) as Record<string, unknown>;
    // An older Penmoss (or another process) changed the doc and left its summary behind.
    setTitle(a.engine.replica.note(id)!, 'Retitled elsewhere');
    await a.engine.save();
    const fresh = a.storage.snapshot!.summaries!.get(id) as Record<string, unknown>;
    expect(fresh['title']).toBe('Retitled elsewhere');
    const bad: Array<[string, unknown]> = [
      ['stale', stale],
      ['another version', { ...fresh, v: SUMMARY_VERSION + 1 }],
      ['another hash', { ...fresh, hash: ((fresh['hash'] as number) + 1) >>> 0 }],
      ['another length', { ...fresh, size: (fresh['size'] as number) + 1 }],
      ['a field missing', { ...fresh, links: undefined }],
      ['no unresolved links listed', { ...fresh, unresolved: undefined }],
      ['a field of another type', { ...fresh, deleted: 'no' }],
      ['not an object', 'Retitled elsewhere'],
      ['nothing', null],
    ];
    for (const [why, summary] of bad) {
      const clone = await nb.open('A', {
        storage: withSummary(a.storage, id, summary),
        secrets: a.secrets,
      });
      expect(clone.engine.replica.summary(id)?.title, why).toBe('Retitled elsewhere');
      // Read from its doc, decoded for it.
      expect(clone.engine.replica.decodedCount, why).toBe(1);
    }
    // And the sync names its file from the doc, not the stale summary.
    const clone = await nb.open('A', {
      storage: withSummary(a.storage, id, stale),
      secrets: a.secrets,
    });
    await clone.engine.sync();
    expect([...nb.rendered().keys()]).toContain('Work/Retitled elsewhere.md');
    expect([...nb.rendered().keys()].some((path) => path.includes('Note 4'))).toBe(false);
  });

  it('pushes exactly what a device with every note decoded pushes', async () => {
    const { nb, a, ids, folders } = await seeded(30);
    const start = nb.head()!;
    const edits = (clone: TestClone) => {
      setTitle(clone.engine.replica.note(ids[3]!)!, 'Three, renamed');
      append(clone, ids[7]!, 'A new line');
      clone.ops.trash(ids[10]!);
      clone.ops.move(ids[13]!, folders[0]!);
      clone.ops.renameFolder(folders[1]!, 'House');
      clone.ops.createNote({
        id: '01M63ZBQZ90000000000000099',
        title: 'Brand new',
        markdown: 'Fresh.',
        folderId: folders[1]!,
      });
    };
    const lazy = await nb.open('A', { storage: a.storage.copy(), secrets: a.secrets });
    edits(lazy);
    await lazy.engine.sync();
    const lazyFiles = nb.rendered();
    expect(lazy.engine.replica.decodedCount).toBeLessThan(ids.length);

    nb.remote.branches.set(nb.branch, start);
    const full = await nb.open('A', { storage: withoutSummaries(a.storage), secrets: a.secrets });
    for (const id of full.engine.replica.noteIds()) full.engine.replica.note(id);
    edits(full);
    await full.engine.sync();
    const fullFiles = nb.rendered();
    for (const [path, text] of fullFiles) expect(lazyFiles.get(path), path).toBe(text);
    expect([...lazyFiles.keys()].sort()).toEqual([...fullFiles.keys()].sort());
  });

  it('a new device, a restart, and the next device all agree', async () => {
    const { nb, a, ids } = await seeded();
    const b = await nb.open('B');
    await b.engine.sync();
    await b.engine.save();
    append(b, ids[2]!, 'from B');
    await b.engine.sync();
    await b.engine.save();
    // A restarts without decoding, pulls B's change, and decodes only the note it changed.
    const again = await nb.open('A', { storage: a.storage, secrets: a.secrets });
    const report = await again.engine.sync();
    expect(again.engine.replica.decodedCount).toBe(1);
    expect(report.changed).toEqual([ids[2]]);
    const c = await nb.open('C');
    await c.engine.sync();
    for (const id of ids) {
      expect(Y.encodeStateVector(again.engine.replica.note(id)!)).toEqual(
        Y.encodeStateVector(c.engine.replica.note(id)!),
      );
    }
  });
});

describe('a replica of stored notes', () => {
  const ID = '01M62F9N00NQ2Y89SH74ZEJVPT';
  const OTHER = '01M62F9N00NQ2Y89SH74ZEJVPV';
  const snapshot = (notes: Array<[string, Uint8Array]>, summaries?: Map<string, unknown>) =>
    ({
      workspace: null,
      notes: new Map(notes),
      meta: EMPTY_META,
      ...(summaries ? { summaries } : {}),
    }) satisfies NotebookSnapshot;

  /** A doc with content Yjs holds back: an update whose dependency it never got. */
  function heldBack(): Uint8Array {
    const source = new Y.Doc();
    source.clientID = 7;
    const updates: Uint8Array[] = [];
    source.on('update', (update: Uint8Array) => updates.push(update));
    const p = new Y.Node('paragraph');
    source.get(NOTE_ROOT).insert(0, [p]);
    p.insert(0, 'one');
    p.insert(3, ' two');
    const doc = new Y.Doc();
    Y.applyUpdate(doc, updates[1]!);
    return Y.encodeStateAsUpdate(doc);
  }

  function plain(text: string, clientID: number): Uint8Array {
    const doc = new Y.Doc();
    doc.clientID = clientID;
    const p = new Y.Node('paragraph');
    doc.get(NOTE_ROOT).insert(0, [p]);
    p.insert(0, text);
    return Y.encodeStateAsUpdate(doc);
  }

  /** A storage holding these docs, as an older Penmoss left them: no summaries. */
  const stored = (notes: Array<[string, Uint8Array]>) => {
    const storage = new MemoryStorage();
    storage.snapshot = snapshot(notes);
    return storage;
  };

  it('decodes a note whose content was held back, and only that one', async () => {
    const storage = stored([
      [ID, heldBack()],
      [OTHER, plain('fine', 9)],
    ]);
    const first = new NotebookReplica(storage.snapshot, 101, () => 1);
    expect(first.hasPending(ID)).toBe(true);
    expect(first.hasPending(OTHER)).toBe(false);
    await first.save(storage);
    const second = new NotebookReplica(storage.snapshot, 102, () => 1);
    expect(second.hasPending(OTHER)).toBe(false);
    expect(second.decodedCount).toBe(0);
    expect(second.hasPending(ID)).toBe(true);
    expect(second.decodedCount).toBe(1);
  });

  it('gives the client ids every doc holds, as decoding them all would', async () => {
    const THIRD = '01M62F9N00NQ2Y89SH74ZEJVPW';
    const notes: Array<[string, Uint8Array]> = [
      [ID, plain('a', 11)],
      [OTHER, plain('b', 12)],
      [THIRD, heldBack()],
    ];
    const decoded = new NotebookReplica(snapshot(notes), 100, () => 1);
    for (const id of decoded.noteIds()) decoded.note(id);
    const expected = [...decoded.usedClientIds()].filter((id) => id !== 100).sort();
    expect(expected).toEqual(expect.arrayContaining([11, 12]));
    const storage = stored(notes);
    const first = new NotebookReplica(storage.snapshot, 101, () => 1);
    for (const id of first.noteIds()) first.note(id);
    await first.save(storage);
    // From the stored summaries, and from the stored bytes where there are none.
    const lazy = new NotebookReplica(storage.snapshot, 102, () => 1);
    expect([...lazy.usedClientIds()].sort()).toEqual(expected);
    expect(lazy.decodedCount).toBe(0);
    const without = new NotebookReplica(snapshot(notes), 103, () => 1);
    expect([...without.usedClientIds()].sort()).toEqual(expected);
    expect(without.decodedCount).toBe(0);
  });

  /** More notes than a replica keeps decoded, all just made and saved. */
  async function many(count = 260) {
    const storage = new MemoryStorage();
    const replica = new NotebookReplica(null, 101, () => 1);
    const ids = Array.from({ length: count }, (_, i) => `note-${String(i).padStart(4, '0')}`);
    for (const id of ids) setTitle(replica.ensureNote(id), `Title ${id}`);
    const held = replica.note(ids[0]!)!;
    await replica.save(storage);
    return { storage, replica, ids, held };
  }

  /** Reads every note but the first, and saves, until the first is the one used longest ago. */
  async function useOthers({ storage, replica, ids }: Awaited<ReturnType<typeof many>>) {
    for (let round = 0; round < 6; round++) {
      for (const id of ids.slice(1)) replica.note(id);
      replica.update({});
      await replica.save(storage);
    }
  }

  it('lets go of saved notes past the last few, which read as they were', async () => {
    const { storage, replica, ids } = await many();
    expect(replica.heldCount).toBe(200);
    expect(replica.noteIds()).toEqual(ids);
    expect([...replica.usedClientIds()]).toEqual([101]);
    const before = replica.decodedCount;
    expect(replica.summary(ids[1]!)?.title).toBe(`Title ${ids[1]}`);
    expect(replica.decodedCount).toBe(before);
    for (const id of ids) {
      expect(readTitle(replica.note(id)!)).toBe(`Title ${id}`);
    }
    // Reading changed nothing: the next save writes nothing, and lets go of them again.
    const saves = storage.saves;
    replica.update({});
    await replica.save(storage);
    expect(storage.saves).toBe(saves + 1);
    expect(replica.heldCount).toBe(200);
  });

  it('gives back the doc something still holds, and keeps a change made to it', async () => {
    const { storage, replica, ids, held } = await many();
    // Changed through the doc held since before it was let go of.
    setTitle(held, 'Changed by its holder');
    expect(replica.note(ids[0]!)).toBe(held);
    expect(replica.state.dirty[ids[0]!]).toBeDefined();
    await replica.save(storage);
    const again = new NotebookReplica(storage.snapshot, 102, () => 1);
    expect(readTitle(again.note(ids[0]!)!)).toBe('Changed by its holder');
  });

  it('keeps a note changed while a save was being written', async () => {
    const { replica, ids } = await many();
    for (const id of ids) replica.note(id);
    setTitle(replica.note(ids[5]!)!, 'First');
    const storage = new MemoryStorage();
    const slow = {
      ...storage,
      save: async (change: Parameters<MemoryStorage['save']>[0]) => {
        await Promise.resolve();
        setTitle(replica.note(ids[5]!)!, 'Second');
        return storage.save(change);
      },
    } as unknown as MemoryStorage;
    await replica.save(slow);
    expect(readTitle(replica.note(ids[5]!)!)).toBe('Second');
    await replica.save(storage);
    const bytes = storage.snapshot!.notes.get(ids[5]!)!;
    const doc = new Y.Doc();
    Y.applyUpdate(doc, bytes);
    expect(readTitle(doc)).toBe('Second');
  });

  it('keeps a note whose content Yjs holds back', async () => {
    const made = await many();
    const { replica, ids } = made;
    Y.applyUpdate(replica.note(ids[0]!)!, heldBack());
    await useOthers(made);
    expect(replica.heldCount).toBe(200);
    expect(replica.hasPending(ids[0]!)).toBe(true);
  });

  it('keeps a note with a deletion of text it has not got yet', async () => {
    const made = await many();
    const { replica, ids } = made;
    // Another writer adds a line and deletes it: the deletion comes first.
    const other = new Y.Doc();
    other.clientID = 7;
    Y.applyUpdate(other, Y.encodeStateAsUpdate(replica.note(ids[0]!)!));
    const updates: Uint8Array[] = [];
    other.on('update', (update: Uint8Array) => updates.push(update));
    const root = other.get(NOTE_ROOT);
    root.insert(0, [new Y.Node('paragraph')]);
    root.delete(0, 1);
    const length = root.length;
    Y.applyUpdate(replica.note(ids[0]!)!, updates[1]!, GIT_ORIGIN);
    await useOthers(made);
    Y.applyUpdate(replica.note(ids[0]!)!, updates[0]!, GIT_ORIGIN);
    expect(replica.note(ids[0]!)!.get(NOTE_ROOT).length).toBe(length);
  });

  it('reads a note without keeping it decoded', () => {
    const replica = new NotebookReplica(snapshot([[ID, plain('a', 11)]]), 101, () => 1);
    const size = replica.read(ID, (doc) => doc.get(NOTE_ROOT).length);
    expect(size).toBe(1);
    expect(replica.heldCount).toBe(0);
    expect(replica.read('nothing', () => 1)).toBeUndefined();
    // One already open is read as it is, changes not saved yet included.
    setTitle(replica.note(ID)!, 'Open');
    expect(replica.read(ID, readTitle)).toBe('Open');
  });

  it('forgets a note dropped before it was decoded, its summary too', async () => {
    const storage = stored([[ID, plain('a', 11)]]);
    const first = new NotebookReplica(storage.snapshot, 101, () => 1);
    first.note(ID);
    await first.save(storage);
    const second = new NotebookReplica(storage.snapshot, 102, () => 1);
    second.dropNote(ID);
    expect(second.has(ID)).toBe(false);
    expect(second.note(ID)).toBeUndefined();
    expect(second.summary(ID)).toBeUndefined();
    await second.save(storage);
    expect(storage.snapshot!.notes.has(ID)).toBe(false);
    expect(storage.snapshot!.summaries!.has(ID)).toBe(false);
  });
});
