// Edit Options… in the notes (PEN-267): an option deleted or renamed leaves every note that holds
// it, the open ones included before their change reaches the store or the list (PEN-402: the
// properties e2e test caught the open note keeping a just-picked option).
import { initNote } from '@penmoss/model/note';
import { readProperty, setProperty } from '@penmoss/model/properties';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import { describe, expect, it } from 'vitest';
import { changeOptions, type OptionChangesHost } from '../../src/properties/option-changes';
import type { LocalNotes } from '../../src/notes/service-types';

/** An open note holding `status`, and a host whose store and list have not seen it yet. */
function openNote(status: string) {
  const replica = createYjs14Replica();
  initNote(
    replica.doc,
    { id: '01OPEN', created: '2026-12-18T09:00:00Z', kind: 'note' },
    'Earthsea',
  );
  setProperty(replica.doc, 'status', status, null, 'select');
  const store = {
    listMeta: () => Promise.resolve([]),
    update: () => Promise.resolve(null),
  } as unknown as LocalNotes;
  let refreshed = 0;
  const host: OptionChangesHost = {
    localStore: () => Promise.resolve(store),
    refreshLocal: () => {
      refreshed++;
      return Promise.resolve();
    },
    listed: () => [],
    openNotes: () => [{ id: '01OPEN', doc: replica.doc }],
    openDoc: (id) => (id === '01OPEN' ? replica.doc : null),
    isReserved: () => false,
  };
  return { doc: replica.doc, host, refreshes: () => refreshed };
}

describe('changeOptions', () => {
  it('deletes the option from an open note the store and the list have not seen yet', async () => {
    const { doc, host, refreshes } = openNote('To Read');
    expect(await changeOptions(host, 'status', {}, new Set(['To Read']))).toEqual(['01OPEN']);
    // The property stays, empty, as the picker shows it ("status: Empty").
    expect(readProperty(doc, 'status')).toBeNull();
    expect(refreshes()).toBe(1);
  });

  it('renames the option in that open note', async () => {
    const { doc, host } = openNote('Reading');
    expect(await changeOptions(host, 'status', { Reading: 'In Progress' }, new Set())).toEqual([
      '01OPEN',
    ]);
    expect(readProperty(doc, 'status')).toBe('In Progress');
  });

  it('leaves an open note holding another option alone', async () => {
    const { doc, host } = openNote('Finished');
    expect(await changeOptions(host, 'status', {}, new Set(['To Read']))).toEqual([]);
    expect(readProperty(doc, 'status')).toBe('Finished');
  });
});
