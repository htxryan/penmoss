/**
 * A base's view in the browser app and on the Mac (PEN-268): the query engine run over the notes
 * this device holds, as their records say, again whenever a note or the tree changes.
 */
import { useMemo } from 'react';
import {
  type BaseDefinition,
  type BaseFile,
  type QueryResult,
  baseFilesOf,
  queryBase,
} from '@penmoss/core/bases';
import { folderPath } from '@penmoss/core/workspace';
import { storedNotePath } from '@penmoss/git-notebook';
import type * as Y from '@y/y';
import type { WorkspaceSnapshot } from '@penmoss/model/workspace';
import { useNoteList, useNotes } from '../notes/hooks';
import type { Notes } from '../notes/service';
import { useWorkspace, useWorkspaceState } from '../workspace/hooks';

/** The notes as a base's files: each in its folder, by its rendered path once it has one. */
export function baseFiles(notes: Notes, snapshot: WorkspaceSnapshot, workspace: Y.Doc): BaseFile[] {
  const folderOf = new Map(snapshot.notes.map((note) => [note.id, note.folderId] as const));
  const paths = new Map<string, string>();
  const pathOf = (folderId: string | null | undefined) => {
    if (!folderId) return '';
    let known = paths.get(folderId);
    if (known === undefined) {
      known = folderPath(snapshot.folders, folderId) ?? '';
      paths.set(folderId, known);
    }
    return known;
  };
  return baseFilesOf(
    notes.baseNotes((id) => ({
      folderPath: pathOf(folderOf.get(id)),
      path: storedNotePath(workspace, id),
    })),
  );
}

/**
 * One view of a base over this device's notes, worked out again as they change. `self` is what
 * `this` is: the base itself, or the note it is shown beside.
 */
export function useBaseQuery(
  base: BaseDefinition | null,
  view: string | undefined,
  self: BaseFile | null = null,
): QueryResult | null {
  const notes = useNotes();
  const workspace = useWorkspace();
  const list = useNoteList();
  const { snapshot } = useWorkspaceState();
  const files = useMemo(
    () => baseFiles(notes, snapshot, workspace.doc),
    // The list changes whenever a record does: its entries are what `baseNotes` reads.
    [notes, list, snapshot, workspace],
  );
  return useMemo(
    () =>
      base ? queryBase({ base, ...(view !== undefined ? { view } : {}), files, this: self }) : null,
    [base, view, files, self],
  );
}
