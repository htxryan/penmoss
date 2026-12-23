import { buildTree } from '@penmoss/core/workspace';
import {
  createFolder,
  moveFolder,
  moveNote,
  readWorkspace,
  registerNote,
} from '@penmoss/model/workspace';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import { afterEach, describe, expect, it } from 'vitest';
import {
  movedCount,
  movedItems,
  offerMoveUndo,
  placesOf,
  undoMove,
} from '../../src/workspace/moved';
import type { ItemRef, MovePlan } from '../../src/workspace/model';
import type { Workspace } from '../../src/workspace/service';

const NOTE: ItemRef = { kind: 'note', id: 'n1' };
const FOLDER: ItemRef = { kind: 'folder', id: 'home' };

/** Projects (Home; n1, n2) and Reading. */
function fixture() {
  const doc = createYjs14Replica().doc;
  createFolder(doc, { id: 'projects', name: 'Projects', parentId: null });
  createFolder(doc, { id: 'reading', name: 'Reading', parentId: null });
  createFolder(doc, { id: 'home', name: 'Home', parentId: 'projects' });
  for (const id of ['n1', 'n2']) registerNote(doc, { id, folderId: 'projects' });
  const tree = () => {
    const { folders, notes } = readWorkspace(doc);
    return buildTree(
      folders,
      notes.map((note) => ({ ...note, title: note.id === 'n1' ? 'Dune' : '', updatedAt: 0 })),
      'manual',
      false,
    );
  };
  const workspace = {
    apply: (plan: MovePlan) => {
      if (plan.type !== 'move') return;
      if (plan.item.kind === 'folder') {
        moveFolder(doc, plan.item.id, plan.parentId, plan.position);
      } else moveNote(doc, plan.item.id, plan.parentId, plan.position);
    },
  } as unknown as Workspace;
  return { doc, tree, workspace };
}

afterEach(() => movedItems.set(null));

describe('Undo after a drag in the tree', () => {
  it('puts a note and a folder back in their folder, at their place', () => {
    const { doc, tree, workspace } = fixture();
    const before = placesOf(tree(), [NOTE, FOLDER]);
    expect(before.map((place) => place.name)).toEqual(['Dune', 'Home']);
    moveNote(doc, 'n1', 'reading', 'a5');
    moveFolder(doc, 'home', 'reading', 'a5');
    expect(offerMoveUndo(workspace, before, tree())).toBe(true);
    const moved = movedItems.get()!;
    expect(moved.folder).toBe('Reading');
    expect(movedCount(moved.places)).toBe('2 items');

    expect(undoMove(moved)).toBeNull();
    expect(placesOf(tree(), [NOTE, FOLDER])).toEqual(before);
  });

  it('offers nothing for a new place in the same folder', () => {
    const { doc, tree, workspace } = fixture();
    const before = placesOf(tree(), [NOTE]);
    moveNote(doc, 'n1', 'projects', 'zz');
    expect(offerMoveUndo(workspace, before, tree())).toBe(false);
    expect(movedItems.get()).toBeNull();
  });

  it('names the top level, and counts notes as notes', () => {
    const { doc, tree, workspace } = fixture();
    const before = placesOf(tree(), [NOTE, { kind: 'note', id: 'n2' }]);
    expect(before[1]!.name).toBe('Untitled');
    for (const id of ['n1', 'n2']) moveNote(doc, id, null, 'a5');
    offerMoveUndo(workspace, before, tree());
    expect(movedItems.get()!.folder).toBeNull();
    expect(movedCount(movedItems.get()!.places)).toBe('2 notes');
  });
});
