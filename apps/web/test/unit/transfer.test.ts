import { buildTree } from '@penmoss/core/workspace';
import { initNote } from '@penmoss/model/note';
import type { NoteRecord } from '@penmoss/model/record';
import { setProperty } from '@penmoss/model/properties';
import { setFrontmatterTag } from '@penmoss/model/tags';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import { describe, expect, it } from 'vitest';
import {
  copyTitle,
  itemsCount,
  topItems,
  transfer,
  type NotebookServices,
} from '../../src/workspace/transfer';

describe("Duplicate's title (T68, #227)", () => {
  it('is "(copy)", then the next free number from the same base', () => {
    expect(copyTitle('Plan', ['Plan'])).toBe('Plan (copy)');
    expect(copyTitle('Plan', ['Plan', 'Plan (copy)'])).toBe('Plan (copy 2)');
    expect(copyTitle('Plan', ['Plan', 'Plan (copy)', 'Plan (copy 2)'])).toBe('Plan (copy 3)');
    // A copy of a copy counts from the same base.
    expect(copyTitle('Plan (copy)', ['Plan', 'Plan (copy)'])).toBe('Plan (copy 2)');
    expect(copyTitle('Plan (copy 2)', ['Plan (copy 2)', 'Plan (copy 7)'])).toBe('Plan (copy 8)');
    // Other notes that only start alike do not count.
    expect(copyTitle('Plan', ['Plans (copy)', 'Plan B (copy 4)'])).toBe('Plan (copy)');
    expect(copyTitle('', [])).toBe('Untitled (copy)');
  });
});

describe('what goes to another notebook (T68, #230)', () => {
  const folder = (id: string, parentId: string | null, position: string) => ({
    id,
    name: id,
    parentId,
    position,
    sortMode: 'manual' as const,
  });
  const note = (id: string, folderId: string | null, position: string) => ({
    id,
    folderId,
    position,
    title: id,
    updatedAt: 0,
  });
  const tree = buildTree(
    [folder('A', null, 'a'), folder('B', 'A', 'a'), folder('C', null, 'b')],
    [note('n1', 'B', 'a'), note('n2', null, 'a'), note('n3', 'C', 'a')],
    'manual',
  );

  it('leaves out what a picked folder already takes', () => {
    expect(
      topItems(tree, [
        { kind: 'folder', id: 'A' },
        { kind: 'folder', id: 'B' },
        { kind: 'note', id: 'n1' },
        { kind: 'note', id: 'n2' },
        { kind: 'note', id: 'n3' },
        { kind: 'note', id: 'n2' },
      ]),
    ).toEqual([
      { kind: 'folder', id: 'A' },
      { kind: 'note', id: 'n2' },
      { kind: 'note', id: 'n3' },
    ]);
  });

  it('names what moved', () => {
    expect(itemsCount(1, 0)).toBe('1 note');
    expect(itemsCount(0, 2)).toBe('2 folders');
    expect(itemsCount(2, 1)).toBe('2 notes and 1 folder');
  });
});

describe("Copy to Notebook's Copy Tags (A1353)", () => {
  const tree = buildTree(
    [],
    [{ id: 'n1', folderId: null, position: 'a', title: 'Plan', updatedAt: 0 }],
    'manual',
  );

  /** A note tagged `work`, and two notebooks: the copies land in `added`. */
  function notebooks() {
    const replica = createYjs14Replica();
    initNote(replica.doc, { id: 'n1', created: '2026-11-13T09:00:00-06:00', kind: 'note' }, 'Plan');
    setFrontmatterTag(replica.doc, 'work', true);
    const state = replica.encodeStateAsUpdate();
    replica.destroy();
    const added: NoteRecord[] = [];
    const deleted: string[] = [];
    const services = (own: boolean): NotebookServices =>
      ({
        notes: {
          list: () => [],
          stateOf: (id: string) => Promise.resolve(own && id === 'n1' ? state : null),
          addCopy: (record: NoteRecord) => {
            added.push(record);
            return record.noteId;
          },
          deleteNote: (id: string) => {
            deleted.push(id);
            return Promise.resolve();
          },
          attachments: { bytes: () => Promise.resolve(null), copyIn: () => Promise.resolve(true) },
        },
        workspace: {
          createFolder: () => 'f',
          registerNote: () => undefined,
          carryFolder: () => undefined,
          deleteFolder: () => undefined,
          notebookOf: () => null,
          getState: () => ({ snapshot: {} }),
          carryPropertyTypes: () => undefined,
          apply: () => undefined,
        },
      }) as unknown as NotebookServices;
    const tagsOf = (record: NoteRecord) => record.tags ?? [];
    return { from: services(true), to: services(false), added, deleted, tagsOf };
  }
  const items = [{ kind: 'note', id: 'n1' }] as const;

  it('copies the tags by default and when ticked', async () => {
    for (const tags of [{}, { tags: true }]) {
      const { from, to, added, tagsOf } = notebooks();
      await transfer({ from, to, tree, items, folderId: null, mode: 'copy', ...tags });
      expect(added.map(tagsOf)).toEqual([['work']]);
    }
  });

  it('leaves them behind when unticked', async () => {
    const { from, to, added, deleted, tagsOf } = notebooks();
    const result = await transfer({
      from,
      to,
      tree,
      items,
      folderId: null,
      mode: 'copy',
      tags: false,
    });
    expect(result.notes).toBe(1);
    expect(added.map(tagsOf)).toEqual([[]]);
    expect(deleted).toEqual([]);
  });

  it('always keeps them on a move', async () => {
    const { from, to, added, deleted, tagsOf } = notebooks();
    await transfer({ from, to, tree, items, folderId: null, mode: 'move', tags: false });
    expect(added.map(tagsOf)).toEqual([['work']]);
    expect(deleted).toEqual(['n1']);
  });
});

describe('what a move to another notebook keeps', () => {
  const CREATED = '2026-11-13T09:00:00-06:00';
  const STATUS = { type: 'select', options: [{ value: 'Done', colour: 'rose' }] } as const;
  const folder = { id: 'A', name: 'Work', parentId: null, position: 'a5' };
  const tree = buildTree(
    [{ ...folder, sortMode: 'alpha', keyPrefix: 'PEN', keyFloor: 9 }],
    [{ id: 'n1', folderId: 'A', position: 'a7', title: 'Plan', updatedAt: 0 }],
    'manual',
  );

  async function move(mode: 'move' | 'copy', keyTaken: boolean) {
    const replica = createYjs14Replica();
    const identity = { id: 'n1', created: CREATED, kind: 'note', key: 'PEN-7' } as const;
    initNote(replica.doc, identity, 'Plan');
    setProperty(replica.doc, 'status', 'Done');
    const state = replica.encodeStateAsUpdate();
    replica.destroy();
    const added: NoteRecord[] = [];
    const said: unknown[][] = [];
    const say =
      (name: string) =>
      (...args: unknown[]) => {
        said.push([name, ...args]);
        return name === 'createFolder' ? 'f' : undefined;
      };
    const services = {
      notes: {
        stateOf: () => Promise.resolve(state),
        addCopy: (record: NoteRecord) => added.push(record),
        hasKey: () => keyTaken,
        list: () => [],
        deleteNote: () => Promise.resolve(),
        attachments: { bytes: () => Promise.resolve(null), copyIn: () => Promise.resolve(true) },
      },
      workspace: {
        createFolder: say('createFolder'),
        carryFolder: say('carryFolder'),
        registerNote: say('registerNote'),
        raiseKeyFloors: say('raiseKeyFloors'),
        getState: () => ({ snapshot: { propertySchema: { status: STATUS } } }),
        carryPropertyTypes: say('carryPropertyTypes'),
        deleteFolder: () => undefined,
        apply: () => undefined,
      },
    } as unknown as NotebookServices;
    const items = [{ kind: 'folder', id: 'A' }] as const;
    await transfer({ from: services, to: services, tree, items, folderId: null, mode });
    return { note: added[0]!, said };
  }

  it('is when each note was made, its key and place, and its folder’s order and counter', async () => {
    const { note, said } = await move('move', false);
    expect(note).toMatchObject({ key: 'PEN-7', createdAt: Date.parse(CREATED) });
    expect(said).toEqual([
      ['createFolder', 'Work', null, undefined],
      [
        'carryFolder',
        'f',
        expect.objectContaining({ keyPrefix: 'PEN', keyFloor: 9, sortMode: 'alpha' }),
        { moved: true },
      ],
      ['registerNote', note.noteId, 'f', 'a7'],
      ['raiseKeyFloors', 'PEN-7'],
      [
        'carryPropertyTypes',
        { status: STATUS },
        [{ properties: { status: 'Done' }, base: null }],
        [],
      ],
    ]);
  });

  it('leaves a key a note there already has, and a copy’s', async () => {
    for (const [mode, taken] of [
      ['move', true],
      ['copy', false],
    ] as const) {
      const { note, said } = await move(mode, taken);
      expect(note.key).toBeUndefined();
      expect(said.map(([name]) => name)).not.toContain('raiseKeyFloors');
    }
  });
});
