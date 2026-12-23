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
import { mergeRegistry, type MergedNotes } from './model';
import type { Workspace } from './service';
import type { WorkspaceSnapshot } from '@penmoss/model/workspace';

export interface FolderTreeData {
  /** The registry and the note list merged (notes the registry does not know yet included). */
  readonly merged: MergedNotes;
  readonly tree: ReturnType<typeof buildTree>;
}

const built = new WeakMap<WorkspaceSnapshot, WeakMap<readonly NoteListEntry[], FolderTreeData>>();
/** Each notebook's last tree: the next one starts from its order (`buildTree`'s `previous`). */
const last = new WeakMap<Workspace, FolderTreeData['tree']>();

/** The tree for this snapshot and list, built at most once for both. */
export function folderTreeOf(
  snapshot: WorkspaceSnapshot,
  list: readonly NoteListEntry[],
  /** The notebook it is drawn for, whose last tree it starts from. */
  workspace?: Workspace,
): FolderTreeData {
  let byList = built.get(snapshot);
  if (!byList) {
    byList = new WeakMap();
    built.set(snapshot, byList);
  }
  let data = byList.get(list);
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
  return snapshot.notes.find((entry) => entry.id === id)?.folderId ?? null;
}

/** The folders note `id` sits in, outermost first; empty at the top level. */
export function useNoteFolders(id: string): readonly string[] {
  const { snapshot } = useWorkspaceState();
  return useMemo(
    () =>
      folderTrail(
        snapshot.folders,
        snapshot.notes.find((entry) => entry.id === id)?.folderId ?? null,
      ),
    [snapshot, id],
  );
}
