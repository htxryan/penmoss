/**
 * New Base (PEN-27, B2): a base with one Table, made in a folder (filtered to that folder, so
 * the folder case is one click) or at the top level (every note), registered there and opened.
 * Guided New Base (PEN-274) makes it with the definition and name its steps chose.
 */
import { type BaseDefinition, emptyBase, folderFilter } from '@penmoss/core/bases';
import { ulid } from '@penmoss/core/ids';
import { folderPath } from '@penmoss/core/workspace';
import { navigate, notePath } from '../router';
import type { Workspace } from '../workspace/service';
import type { Notes } from './service';

/**
 * Makes a base in `folderId` (null: the top level), opens it, and returns its id: the blank one,
 * or the definition and title given.
 */
export function newBase(
  notes: Notes,
  workspace: Workspace,
  folderId: string | null,
  made: { readonly base: BaseDefinition; readonly title: string } | null = null,
): string {
  const path =
    folderId === null ? null : folderPath(workspace.getState().snapshot.folders, folderId);
  const id = notes.create(
    new Date(),
    made
      ? { base: made.base, title: made.title }
      : { base: emptyBase(ulid(), path ? folderFilter(path) : undefined) },
  );
  workspace.registerNote(id, folderId);
  navigate(notePath(id));
  return id;
}
