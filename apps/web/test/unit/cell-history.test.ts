import { initNote } from '@penmoss/model/note';
import { readProperty, setProperty } from '@penmoss/model/properties';
import { createYjs14Replica, type Yjs14Replica } from '@penmoss/model/yjs14';
import { beforeEach, describe, expect, it } from 'vitest';
import { CellHistory } from '../../src/bases/cell-history';
import { valueTyped } from '../../src/properties/typed-value';

const docs = new Map<string, Yjs14Replica>();
const notes = {
  editNote: (id: string, edit: (doc: Yjs14Replica['doc']) => void) => {
    edit(docs.get(id)!.doc);
    return Promise.resolve();
  },
};
const value = (id: string, name: string) => readProperty(docs.get(id)!.doc, name);

beforeEach(() => {
  docs.clear();
  for (const id of ['dune', 'emma']) {
    const replica = createYjs14Replica();
    initNote(replica.doc, { id, created: '2026-12-02T09:00:00Z', kind: 'note' }, id);
    docs.set(id, replica);
  }
  setProperty(docs.get('dune')!.doc, 'rating', 5);
});

describe('Undo in a base', () => {
  it('puts a cell back and does it again', async () => {
    const history = new CellHistory();
    await history.change(notes, [{ noteId: 'dune', name: 'rating', value: 3, type: 'number' }]);
    await history.change(notes, [{ noteId: 'emma', name: 'rating', value: 4, type: 'number' }]);
    await history.undo(notes);
    expect(value('emma', 'rating'), 'it had none').toBeUndefined();
    await history.undo(notes);
    expect(value('dune', 'rating')).toBe(5);
    await history.undo(notes);
    await history.undo(notes, true);
    expect(value('dune', 'rating')).toBe(3);
    expect(value('emma', 'rating')).toBeUndefined();
  });

  it('undoes cards moved together as one step, out of a lane with no value too', async () => {
    const history = new CellHistory();
    const ids = ['dune', 'emma'];
    const move = (to: string | undefined) =>
      history.change(
        notes,
        ids.map((noteId) => ({ noteId, name: 'status', value: to, type: 'select' as const })),
      );
    await move('Reading');
    await move(undefined);
    expect(ids.map((id) => value(id, 'status'))).toEqual([undefined, undefined]);
    await history.undo(notes);
    expect(ids.map((id) => value(id, 'status'))).toEqual(['Reading', 'Reading']);
  });

  it('leaves a value that was changed again since', async () => {
    const history = new CellHistory();
    await history.change(notes, [{ noteId: 'dune', name: 'rating', value: 3, type: 'number' }]);
    setProperty(docs.get('dune')!.doc, 'rating', 1);
    await history.undo(notes);
    expect(value('dune', 'rating')).toBe(1);
  });
});

describe('What a property field holds', () => {
  const field = (badInput: boolean) =>
    ({ value: 'typed', validity: { badInput } }) as unknown as HTMLInputElement;

  it('is refused while half typed, and the field cleared; an emptied field is empty', () => {
    const half = field(true);
    expect(valueTyped('number', '', half)).toBeUndefined();
    expect(half.value).toBe('');
    expect(valueTyped('number', '', field(false))).toBeNull();
    expect(valueTyped('number', '4.5', field(false))).toBe(4.5);
  });
});
