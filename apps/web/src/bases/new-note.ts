/**
 * New Note in a base (PEN-269, B10): a note holding every property the base's and the view's
 * filters pin (`status == "Reading"` sets Status; a Board lane adds its own value), in the base's
 * New Notes Go In folder. Automatic is the folder the filter names (`file.inFolder("Reading")`),
 * or else the folder holding the base.
 */
import { type BaseDefinition, type BaseView, pinnedByFilters } from '@penmoss/core/bases';
import type { PropertyValue } from '@penmoss/core/properties';
import { folderPath } from '@penmoss/core/workspace';
import { setProperty } from '@penmoss/model/properties';
import type { WorkspaceSnapshot } from '@penmoss/model/workspace';

/** New Notes Go In's value for the top level (a folder id otherwise; absent: Automatic). */
export const TOP_LEVEL = '/';

/** Where New Note puts a note: a folder id (null: the top level), and its name for the toast. */
export interface NewNotePlace {
  readonly folderId: string | null;
  readonly name: string;
  /** Whether it is Automatic's choice rather than a folder set in Base Settings. */
  readonly automatic: boolean;
}

/** The folder whose path (`Reading/Sci-Fi`) is `path`, or undefined. */
export function folderByPath(snapshot: WorkspaceSnapshot, path: string): string | undefined {
  const wanted = path.replace(/^\/+|\/+$/g, '').toLowerCase();
  return snapshot.folders.find(
    (folder) => (folderPath(snapshot.folders, folder.id) ?? '').toLowerCase() === wanted,
  )?.id;
}

const nameOf = (snapshot: WorkspaceSnapshot, folderId: string | null) =>
  folderId === null
    ? 'the top level'
    : (snapshot.folders.find((folder) => folder.id === folderId)?.name ?? 'the top level');

/** Automatic's folder: the one the filters name, or else the base's own. */
export function automaticPlace(
  snapshot: WorkspaceSnapshot,
  base: BaseDefinition,
  view: BaseView | undefined,
  baseId: string,
): NewNotePlace {
  const pinned = pinnedByFilters([base.filters, view?.filters]);
  const named = pinned.folder !== null ? folderByPath(snapshot, pinned.folder) : undefined;
  const folderId = named ?? snapshot.notes.find((note) => note.id === baseId)?.folderId ?? null;
  return { folderId, name: nameOf(snapshot, folderId), automatic: true };
}

/** Where New Note puts a note: the folder Base Settings names while it exists, else Automatic. */
export function newNotePlace(
  snapshot: WorkspaceSnapshot,
  base: BaseDefinition,
  view: BaseView | undefined,
  baseId: string,
): NewNotePlace {
  const set = base.newNotesIn;
  if (set === TOP_LEVEL) return { folderId: null, name: 'the top level', automatic: false };
  if (set && snapshot.folders.some((folder) => folder.id === set)) {
    return { folderId: set, name: nameOf(snapshot, set), automatic: false };
  }
  return automaticPlace(snapshot, base, view, baseId);
}

/** The properties a new note made in `view` starts with (and a lane's own, `extra`). */
export function newNoteProperties(
  base: BaseDefinition,
  view: BaseView | undefined,
  extra: Readonly<Record<string, PropertyValue>> = {},
): Record<string, PropertyValue> {
  return { ...pinnedByFilters([base.filters, view?.filters]).properties, ...extra };
}

/** Sets the properties on a new note's document. */
export function fillNewNote(
  doc: Parameters<typeof setProperty>[0],
  properties: Readonly<Record<string, PropertyValue>>,
): void {
  for (const [name, value] of Object.entries(properties)) setProperty(doc, name, value);
}
