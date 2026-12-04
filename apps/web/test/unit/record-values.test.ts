import { initNote } from '@penmoss/model/note';
import { setProperty } from '@penmoss/model/properties';
import type { NoteRecord } from '@penmoss/model/record';
import { recordFromDoc } from '@penmoss/model/records';
import * as Y from '@y/y';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Notes } from '../../src/notes/service';
import { testNotes } from './support/local-sources';
import { memoryNotes } from './support/memory-notes';

const stop: Notes[] = [];
afterEach(() => {
  for (const notes of stop.splice(0)) notes.stop();
});

function setup() {
  const store = memoryNotes();
  const notes = testNotes(store, { persistStorage: () => Promise.resolve(true) });
  stop.push(notes);
  return { notes, store };
}

function storeNote(
  store: ReturnType<typeof memoryNotes>,
  id: string,
  values: Record<string, string | number>,
  kind: 'note' | 'daily' = 'note',
): void {
  const doc = new Y.Doc();
  initNote(doc, { id, created: '2026-12-03T09:00:00+00:00', kind }, id);
  for (const [name, value] of Object.entries(values)) setProperty(doc, name, value);
  store.records.set(id, recordFromDoc(id, doc, { unsynced: false, updatedAt: 1 }));
}

/** The record as a build before B5 stored it. */
function older(record: NoteRecord): NoteRecord {
  const copy: { -readonly [K in keyof NoteRecord]: NoteRecord[K] } = { ...record };
  delete copy.properties;
  delete copy.kind;
  delete copy.valuesVersion;
  return copy;
}

describe('the note list carries property values and kinds (B5)', () => {
  it('fills in records stored before B5 once, in the background', async () => {
    const { notes, store } = setup();
    storeNote(store, 'A', { status: 'Reading', rating: 4 });
    storeNote(store, 'D', {}, 'daily');
    storeNote(store, 'C', { status: 'Done' });
    for (const id of ['A', 'D']) store.records.set(id, older(store.records.get(id)!));
    const update = vi.spyOn(store, 'update');

    await notes.refreshLocal();
    await vi.waitFor(() =>
      expect(notes.list().find((entry) => entry.id === 'A')?.properties).toEqual({
        status: 'Reading',
        rating: 4,
      }),
    );
    await vi.waitFor(() => expect(notes.list().find((e) => e.id === 'D')?.kind).toBe('daily'));
    expect(store.records.get('A')!.valuesVersion).toBeGreaterThan(0);
    // C was stored with its values: it is never read again.
    expect(update.mock.calls.map(([id]) => id).sort()).toEqual(['A', 'D']);

    await notes.refreshLocal();
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('an open note’s record follows its property edits', async () => {
    const { notes, store } = setup();
    storeNote(store, 'A', { status: 'To Read' });
    await notes.refreshLocal();
    const open = notes.openNote('A');
    await open.ready;
    setProperty(open.replica.doc, 'status', 'Reading');
    setProperty(open.replica.doc, 'rating', 5);
    await open.flush();
    expect(store.records.get('A')!.properties).toEqual({ status: 'Reading', rating: 5 });
    await notes.refreshLocal();
    expect(notes.list().find((entry) => entry.id === 'A')?.properties).toEqual({
      status: 'Reading',
      rating: 5,
    });
  });
});
