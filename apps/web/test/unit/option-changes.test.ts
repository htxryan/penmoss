/**
 * Edit Options… in the notes (PEN-267): an open note whose option was picked a moment ago, so its
 * replica holds it but the list and the store don't yet, still loses a deleted option and takes a
 * renamed one.
 */
import { readProperty, setProperty } from '@penmoss/model/properties';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { changeOptions } from '../../src/notes/option-changes';
import { memoryNotes } from './support/memory-notes';

function host(open: Map<string, Y.Doc>) {
  const store = memoryNotes();
  return {
    localStore: () => Promise.resolve(store),
    refreshLocal: () => Promise.resolve(),
    listed: () => [],
    openDoc: (id: string) => open.get(id) ?? null,
    openIds: () => open.keys(),
    isReserved: () => false,
  };
}

describe('changeOptions', () => {
  it('changes an open note whose value is not stored or listed yet', async () => {
    const picked = new Y.Doc();
    setProperty(picked, 'status', 'To Read');
    const renamed = new Y.Doc();
    setProperty(renamed, 'status', 'Reading');
    const other = new Y.Doc();
    setProperty(other, 'shelf', 'Fiction');
    const open = new Map([
      ['picked', picked],
      ['renamed', renamed],
      ['other', other],
    ]);

    const changed = await changeOptions(
      host(open),
      'status',
      { Reading: 'In Progress' },
      new Set(['To Read']),
    );

    expect(changed.sort()).toEqual(['picked', 'renamed']);
    expect(readProperty(picked, 'status')).toBeNull();
    expect(readProperty(renamed, 'status')).toBe('In Progress');
    expect(readProperty(other, 'shelf')).toBe('Fiction');
  });
});
