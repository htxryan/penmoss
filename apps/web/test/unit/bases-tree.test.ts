/**
 * Bases in the sidebar and as items (PEN-27, T2): a base's row carries its kind (its own icon),
 * New Base makes a base with one Table, filtered to the folder it is made in, and the note
 * listings that search, link and describe leave it out.
 */
import { folderFilter } from '@penmoss/core/bases';
import { buildTree } from '@penmoss/core/workspace';
import { readBase } from '@penmoss/model/base';
import { readIdentity } from '@penmoss/model/note';
import { readWorkspace, registerNote } from '@penmoss/model/workspace';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import * as Y from '@y/y';
import { afterEach, describe, expect, it } from 'vitest';
import type { NoteListEntry } from '../../src/notes/list';
import type { Notes } from '../../src/notes/service';
import { mergeRegistry, visibleRows } from '../../src/workspace/model';
import { testNotes } from './support/local-sources';
import { memoryNotes } from './support/memory-notes';

const stop: Notes[] = [];
afterEach(() => {
  for (const notes of stop.splice(0)) notes.stop();
});

describe('a base in the tree (PEN-27)', () => {
  it('is a row of its own kind, so the tree draws the base icon', () => {
    const doc = createYjs14Replica().doc;
    registerNote(doc, { id: 'n', folderId: null });
    registerNote(doc, { id: 'b', folderId: null });
    const list: NoteListEntry[] = [
      { id: 'n', title: 'Dune', excerpt: '', updatedAt: 0, unsynced: false, tags: [] },
      {
        id: 'b',
        title: 'Reading',
        excerpt: '',
        updatedAt: 0,
        unsynced: false,
        tags: [],
        kind: 'base',
      },
    ];
    const merged = mergeRegistry(readWorkspace(doc), list);
    const rows = visibleRows(buildTree([], merged.entries, 'alpha'), new Set());
    expect(rows.map((row) => [row.id, row.kind === 'note' ? (row.base ?? false) : null])).toEqual([
      ['n', false],
      ['b', true],
    ]);
  });

  it('New Base makes a base with one Table, filtered to its folder', async () => {
    const store = memoryNotes();
    const notes = testNotes(store, { persistStorage: () => Promise.resolve(true) });
    stop.push(notes);
    const id = notes.create(new Date(), {
      base: {
        formulas: {},
        properties: {},
        summaries: {},
        views: [{ id: 'v', type: 'table', name: 'Table' }],
        filters: folderFilter('Reading'),
      },
    });
    expect(notes.kindOf(id)).toBe('base');
    expect(notes.list().find((entry) => entry.id === id)?.kind).toBe('base');
    await notes.settled(id);
    const record = store.records.get(id)!;
    expect(record.kind).toBe('base');
    const doc = new Y.Doc();
    Y.applyUpdate(doc, record.update);
    expect(readIdentity(doc).kind).toBe('base');
    expect(readBase(doc).filters).toEqual({ and: ['file.inFolder("Reading")'] });
    expect(readBase(doc).views.map((view) => view.name)).toEqual(['Table']);
    // Nothing that searches or links notes lists it.
    expect(notes.localLinks().map((each) => each.id)).not.toContain(id);
    expect((await notes.localTexts()).map((each) => each.noteId)).not.toContain(id);
  });
});
