/**
 * The folder tree, built in one place (the T39 review, T41): the sidebar's
 * tree, the folder picker (Move to folder…) and the note's folder path (its
 * breadcrumb and the Info panel) all read it from here.
 *
 * The tree is built once per workspace snapshot and note list and shared by
 * every component that asks for it, so a second reader costs nothing.
 */
import { buildTree } from '@penmoss/core/workspace';
import { useMemo } from 'react';
import { folderTrail, type NoteListEntry, useNoteList } from '../notes';
import { useWorkspace, useWorkspaceState } from './hooks';
import { mergeRegistry, registeredNotes, type MergedNotes } from './model';
import type { Workspace } from './service';
import type { WorkspaceSnapshot } from '@penmoss/model/workspace';

export interface FolderTreeData {
  /** The registry and the note list merged (notes the registry does not know yet included). */
  readonly merged: MergedNotes;
  readonly tree: ReturnType<typeof buildTree>;
}

interface Built {
  readonly byList: WeakMap<readonly NoteListEntry[], FolderTreeData>;
  latest: { readonly list: readonly NoteListEntry[]; readonly data: FolderTreeData } | null;
}

const built = new WeakMap<WorkspaceSnapshot, Built>();
/** Each notebook's last tree: the next one starts from its order (`buildTree`'s `previous`). */
const last = new WeakMap<Workspace, FolderTreeData['tree']>();

/**
 * Whether two lists give the same tree: the same notes in the same order, and nothing the tree
 * shows or sorts by differs. Typing changes the list once a second, by an edit time.
 */
function sameTree(
  snapshot: WorkspaceSnapshot,
  before: readonly NoteListEntry[],
  list: readonly NoteListEntry[],
): boolean {
  if (before.length !== list.length) return false;
  let sortsByTime: boolean | null = null;
  return list.every((note, i) => {
    const old = before[i]!;
    if (old === note) return true;
    if (
      old.id !== note.id ||
      old.title !== note.title ||
      old.key !== note.key ||
      old.kind !== note.kind
    ) {
      return false;
    }
    if (old.updatedAt === note.updatedAt) return true;
    sortsByTime ??=
      snapshot.rootSortMode === 'modified' ||
      snapshot.folders.some((folder) => folder.sortMode === 'modified');
    return !sortsByTime;
  });
}

/** The tree for this snapshot and list, built at most once for both. */
export function folderTreeOf(
  snapshot: WorkspaceSnapshot,
  list: readonly NoteListEntry[],
  /** The notebook it is drawn for, whose last tree it starts from. */
  workspace?: Workspace,
): FolderTreeData {
  let known = built.get(snapshot);
  if (!known) {
    known = { byList: new WeakMap(), latest: null };
    built.set(snapshot, known);
  }
  const { byList, latest } = known;
  let data = byList.get(list);
  if (!data && latest && sameTree(snapshot, latest.list, list)) {
    data = latest.data;
    byList.set(list, data);
    known.latest = { list, data };
  }
  if (!data) {
    const merged = mergeRegistry(snapshot, list);
    data = {
      merged,
      tree: buildTree(
        snapshot.folders,
        merged.entries,
        snapshot.rootSortMode,
        snapshot.rootTogether === true,
        workspace ? last.get(workspace) : null,
      ),
    };
    if (workspace) last.set(workspace, data.tree);
    byList.set(list, data);
    known.latest = { list, data };
  }
  return data;
}

/**
 * The folder tree, or null while `enabled` is false (the folder picker builds
 * it only while it is open, not on every edit).
 */
export function useFolderTree(enabled: true): FolderTreeData;
export function useFolderTree(enabled: boolean): FolderTreeData | null;
export function useFolderTree(enabled: boolean): FolderTreeData | null {
  const workspace = useWorkspace();
  const { snapshot } = useWorkspaceState();
  const list = useNoteList();
  return enabled ? folderTreeOf(snapshot, list, workspace) : null;
}

/** The folder note `id` sits in, or null at the top level. */
export function useNoteFolderId(id: string): string | null {
  const { snapshot } = useWorkspaceState();
  return registeredNotes(snapshot).get(id)?.folderId ?? null;
}

/** The folders note `id` sits in, outermost first; empty at the top level. */
export function useNoteFolders(id: string): readonly string[] {
  const { snapshot } = useWorkspaceState();
  return useMemo(
    () => folderTrail(snapshot.folders, registeredNotes(snapshot).get(id)?.folderId ?? null),
    [snapshot, id],
  );
}
