/** Where a note or folder goes beside a sibling, for Manual order (`before`, `after`, or the end). */
import { compareOrder, orderAt } from '@penmoss/core/workspace';
import { moveFolder, moveNote, type WorkspaceSnapshot } from '@penmoss/model/workspace';
import type * as Y from '@y/y';

export interface Beside {
  readonly before?: string;
  readonly after?: string;
}

interface Sibling {
  readonly kind: 'folder' | 'note';
  readonly id: string;
  readonly position: string;
}

/** What a place comes to: the item's key, and siblings that must take a new one for it to fit. */
export interface SiblingPlace {
  readonly position: string;
  readonly respace: readonly Sibling[];
}

/**
 * The place of `id` in `parentId` beside the sibling `place` names, or at the end without one.
 * Null when that sibling is not there. In a folder whose subfolders and notes share one order
 * (T62 item 6), both count; two siblings with one key are given their own.
 */
export function siblingPlace(
  tree: WorkspaceSnapshot,
  kind: 'folder' | 'note',
  id: string,
  parentId: string | null,
  place: Beside | undefined,
): SiblingPlace | null {
  const together =
    parentId === null
      ? tree.rootTogether === true
      : tree.folders.find((folder) => folder.id === parentId)?.together === true;
  const siblings: Sibling[] = [];
  if (together || kind === 'folder') {
    for (const each of tree.folders) {
      if (each.parentId === parentId) {
        siblings.push({ kind: 'folder', id: each.id, position: each.position });
      }
    }
  }
  if (together || kind === 'note') {
    for (const each of tree.notes) {
      if (each.folderId === parentId) {
        siblings.push({ kind: 'note', id: each.id, position: each.position });
      }
    }
  }
  const others = siblings.filter((each) => each.kind !== kind || each.id !== id).sort(compareOrder);
  const anchor = place?.before ?? place?.after;
  let index = others.length;
  if (anchor !== undefined) {
    const at = others.findIndex((each) => each.id === anchor);
    if (at < 0) return null;
    index = place?.before !== undefined ? at : at + 1;
  }
  const { position, respace } = orderAt(others, index);
  return {
    position,
    respace: respace.map((each) => ({ ...others[each.index]!, position: each.position })),
  };
}

/** Gives the siblings `place` re-keys their new keys, where they are. */
export function respaceSiblings(
  workspace: Y.Doc,
  parentId: string | null,
  place: SiblingPlace,
): void {
  for (const { kind, id, position } of place.respace) {
    if (kind === 'folder') moveFolder(workspace, id, parentId, position);
    else moveNote(workspace, id, parentId, position);
  }
}
