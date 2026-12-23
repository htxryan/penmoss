/**
 * What was just moved to another folder, for the toast that offers Undo: by a drag in the tree (a
 * drop is easy to miss by a row, and the note then seems lost) or Move to Folder…. A new place in
 * the same folder says nothing.
 */
import type { WorkspaceTree } from '@penmoss/core/workspace';
import { displayTitle } from '@penmoss/core/titles';
import { counted } from '@penmoss/core/words';
import { createStore } from '../store';
import { applyMovePlan } from './apply-plan';
import { childrenOf, parentOf, type ItemRef } from './model';
import type { Workspace } from './service';

/** Where an item was before the move. */
export interface Place {
  readonly item: ItemRef;
  readonly name: string;
  readonly parentId: string | null;
  readonly position: string;
}

export interface Moved {
  readonly places: readonly Place[];
  /** The folder they went to (null: the top level). */
  readonly folder: string | null;
  /** The notebook they are in, the one Undo puts them back in. */
  readonly workspace: Workspace;
}

/** How long the toast stays once it is neither pointed at nor focused. */
export const MOVED_MS = 8000;

export const movedItems = createStore<Moved | null>(null);

/** Where each of `items` is in `tree` now. */
export function placesOf(tree: WorkspaceTree, items: readonly ItemRef[]): Place[] {
  return items.flatMap((item) => {
    const parentId = parentOf(tree, item);
    const child = childrenOf(tree, parentId).find(
      (each) => each.kind === item.kind && each.id === item.id,
    );
    if (!child) return [];
    const name = child.kind === 'folder' ? child.folder.name : displayTitle(child.note.title);
    return [{ item, name, parentId, position: child.position }];
  });
}

/** Offers Undo for those of `before` that `now` has in another folder; true when any is. */
export function offerMoveUndo(
  workspace: Workspace,
  before: readonly Place[],
  now: WorkspaceTree,
): boolean {
  const places = before.filter((place) => parentOf(now, place.item) !== place.parentId);
  if (places.length === 0) return false;
  const to = parentOf(now, places[0]!.item);
  const folder = to === null ? null : (now.byId.get(to)?.name ?? null);
  movedItems.set({ places, folder, workspace });
  return true;
}

/** Puts everything back where it was; says why for the first that can't go. */
export function undoMove(moved: Moved): string | null {
  let refused: string | null = null;
  for (const { item, parentId, position } of moved.places) {
    const applied = applyMovePlan(moved.workspace, {
      type: 'move',
      item,
      parentId,
      position,
      respace: [],
    });
    if (applied.type === 'refused') refused ??= applied.reason;
  }
  return refused;
}

/** "3 notes", "2 folders" or "4 items" for a mix. */
export function movedCount(places: readonly Place[]): string {
  const kinds = new Set(places.map((place) => place.item.kind));
  return counted(places.length, kinds.size > 1 ? 'item' : [...kinds][0]!);
}
