/**
 * Agent activity diffing: compares two commit workspace readings and derives the human-readable
 * summary lines, activity kinds, and undo inverses for one agent commit.
 */
import { displayTitle } from '@penmoss/core/titles';
import { folderPath, type SortMode } from '@penmoss/core/workspace';
import {
  FOLDER_TRASH_DAYS,
  NOTEBOOK_MAP,
  readFolderTrash,
  readSettings,
  readWorkspace,
  type TrashedFolder,
  type WorkspaceSnapshot,
} from '@penmoss/model/workspace';
import type * as Y from '@y/y';
import { purgedIds } from '../purge';
import { sessionLabel, type CommitSession } from '../sessions';

export type ActivityKind =
  | 'folder.create'
  | 'folder.rename'
  | 'folder.move'
  | 'folder.reorder'
  | 'folder.sort'
  | 'folder.delete'
  | 'root.sort'
  | 'note.move'
  | 'note.reorder'
  | 'settings';

/** `GET /api/agent-activity`'s entries. */
export interface ActivityEntry {
  readonly id: number;
  readonly at: number;
  readonly actor: { readonly id: string; readonly label: string };
  readonly kinds: readonly ActivityKind[];
  readonly summary: string;
  readonly undoneAt: number | null;
  readonly undoneBy: string | null;
}

export type Inverse =
  | { readonly op: 'deleteFolder'; readonly id: string; readonly name: string }
  | {
      readonly op: 'folder';
      readonly id: string;
      readonly name?: { readonly now: string; readonly back: string };
      readonly place?: {
        readonly nowParent: string | null;
        readonly nowPosition: string;
        readonly backParent: string | null;
        readonly backPosition: string;
      };
      readonly sort?: { readonly now: SortMode; readonly back: SortMode };
    }
  | { readonly op: 'rootSort'; readonly now: SortMode; readonly back: SortMode }
  | {
      readonly op: 'noteMove';
      readonly id: string;
      readonly title: string;
      readonly nowFolder: string | null;
      readonly nowPosition: string;
      readonly backFolder: string | null;
      readonly backPosition: string;
    }
  | { readonly op: 'restoreFolder'; readonly id: string; readonly name: string }
  | {
      readonly op: 'settings';
      readonly set: Record<string, unknown>;
      readonly base: Record<string, unknown>;
    };

/** A commit's workspace as `changesOf` reads it, decoded once (#174 merge check). */
export interface Reading {
  readonly workspace: WorkspaceSnapshot;
  readonly settings: Record<string, unknown>;
  /** Folders in Trash at the commit (each with when), however long ago. */
  readonly trash: readonly TrashedFolder[];
  /** Notes deleted for good at the commit (A828). */
  readonly purged: ReadonlySet<string>;
}

/** What one agent commit changed, kept by commit, with the titles it was worded with. */
export interface Derived {
  readonly kinds: ActivityKind[];
  readonly parts: string[];
  readonly inverses: Inverse[];
  readonly titles: ReadonlyMap<string, string>;
}

/** A setting's value for a summary: short and readable. */
function shownValue(value: unknown): string {
  if (value === null || value === undefined) return 'its default';
  const text = typeof value === 'string' ? `“${value}”` : JSON.stringify(value);
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

/** An entry's id: the commit's first 13 hex digits, a whole number below 2^53. */
export const activityId = (commit: string): number => Number.parseInt(commit.slice(0, 13), 16);

export function readingOf(doc: Y.Doc): Reading {
  return {
    workspace: readWorkspace(doc),
    settings: readSettings(doc, NOTEBOOK_MAP),
    // Every entry, whenever deleted: `changesOf` keeps those in Trash at the change's time.
    trash: readFolderTrash(doc, Number.NEGATIVE_INFINITY),
    purged: purgedIds(doc),
  };
}

/** An entry's actor (PEN-152): the sessions its commit names, else the writer's label. */
export function actorLabel(writer: string, sessions: readonly CommitSession[]): string {
  return sessions.length === 0 ? writer : sessions.map(sessionLabel).join(', ');
}

/** What one commit of an agent changed, with each part's inverse. */
export function changesOf(
  before: Reading,
  after: Reading,
  at: number,
  titles: ReadonlyMap<string, string>,
): { kinds: ActivityKind[]; parts: string[]; inverses: Inverse[] } {
  const was = before.workspace;
  const now = after.workspace;
  const kinds: ActivityKind[] = [];
  const parts: string[] = [];
  const inverses: Inverse[] = [];
  const wasFolder = new Map(was.folders.map((folder) => [folder.id, folder]));
  const nowFolder = new Map(now.folders.map((folder) => [folder.id, folder]));
  const named = (snapshot: WorkspaceSnapshot, id: string | null) =>
    id === null ? 'the top level' : `“${folderPath(snapshot.folders, id) ?? id}”`;

  // Made: a folder at the commit that was not there before.
  for (const folder of now.folders) {
    if (wasFolder.has(folder.id)) continue;
    kinds.push('folder.create');
    parts.push(`Made the folder ${named(now, folder.id)}`);
    inverses.push({ op: 'deleteFolder', id: folder.id, name: folder.name });
  }
  // Renamed, moved, reordered, sorted.
  for (const afterFolder of now.folders) {
    const beforeFolder = wasFolder.get(afterFolder.id);
    if (!beforeFolder) continue;
    const renamed = beforeFolder.name !== afterFolder.name;
    const moved = beforeFolder.parentId !== afterFolder.parentId;
    const reordered = !moved && beforeFolder.position !== afterFolder.position;
    const sorted = beforeFolder.sortMode !== afterFolder.sortMode;
    if (!renamed && !moved && !reordered && !sorted) continue;
    if (renamed) {
      kinds.push('folder.rename');
      parts.push(`Renamed the folder “${beforeFolder.name}” to “${afterFolder.name}”`);
    }
    if (moved) {
      kinds.push('folder.move');
      parts.push(`Moved the folder “${afterFolder.name}” into ${named(now, afterFolder.parentId)}`);
    }
    if (reordered) {
      kinds.push('folder.reorder');
      parts.push(`Reordered the folder “${afterFolder.name}”`);
    }
    if (sorted) {
      kinds.push('folder.sort');
      parts.push(`Sorted the folder “${afterFolder.name}” by ${afterFolder.sortMode}`);
    }
    inverses.push({
      op: 'folder',
      id: afterFolder.id,
      ...(renamed ? { name: { now: afterFolder.name, back: beforeFolder.name } } : {}),
      ...(moved || reordered
        ? {
            place: {
              nowParent: afterFolder.parentId,
              nowPosition: afterFolder.position,
              backParent: beforeFolder.parentId,
              backPosition: beforeFolder.position,
            },
          }
        : {}),
      ...(sorted ? { sort: { now: afterFolder.sortMode, back: beforeFolder.sortMode } } : {}),
    });
  }
  if (was.rootSortMode !== now.rootSortMode) {
    kinds.push('root.sort');
    parts.push(`Sorted the top level by ${now.rootSortMode}`);
    inverses.push({ op: 'rootSort', now: now.rootSortMode, back: was.rootSortMode });
  }
  // Moved and reordered notes: not those a deleted folder moved up (its Restore puts them back),
  // nor notes filed or taken out (made, to Trash, deleted for good: History's or Trash's).
  const gone = new Set(was.folders.filter((f) => !nowFolder.has(f.id)).map((f) => f.id));
  const wasNote = new Map(was.notes.map((note) => [note.id, note]));
  for (const afterNote of now.notes) {
    const beforeNote = wasNote.get(afterNote.id);
    if (!beforeNote || (beforeNote.folderId !== null && gone.has(beforeNote.folderId))) continue;
    if (beforeNote.folderId === afterNote.folderId && beforeNote.position === afterNote.position) {
      continue;
    }
    const title = displayTitle(titles.get(afterNote.id));
    const moved = beforeNote.folderId !== afterNote.folderId;
    kinds.push(moved ? 'note.move' : 'note.reorder');
    parts.push(
      moved
        ? `Moved “${title}” from ${named(was, beforeNote.folderId)} to ${named(now, afterNote.folderId)}`
        : `Reordered “${title}” in ${named(now, afterNote.folderId)}`,
    );
    inverses.push({
      op: 'noteMove',
      id: afterNote.id,
      title,
      nowFolder: afterNote.folderId,
      nowPosition: afterNote.position,
      backFolder: beforeNote.folderId,
      backPosition: beforeNote.position,
    });
  }
  // Settings: the notebook's own (A827).
  const wasSettings = before.settings;
  const nowSettings = after.settings;
  const keys = [...new Set([...Object.keys(wasSettings), ...Object.keys(nowSettings)])].sort();
  const written = keys.filter(
    (key) => JSON.stringify(wasSettings[key] ?? null) !== JSON.stringify(nowSettings[key] ?? null),
  );
  if (written.length > 0) {
    kinds.push('settings');
    parts.push(written.map((key) => `Set ${key} to ${shownValue(nowSettings[key])}`).join('; '));
    inverses.push({
      op: 'settings',
      set: Object.fromEntries(written.map((key) => [key, wasSettings[key] ?? null])),
      base: Object.fromEntries(written.map((key) => [key, nowSettings[key] ?? null])),
    });
  }
  // Deleted: only the top one of a deleted tree (its subfolders went to Trash with it).
  const trashed = new Set(
    after.trash
      .filter((entry) => at - entry.deletedAt <= FOLDER_TRASH_DAYS * 24 * 60 * 60 * 1000)
      .map((entry) => entry.id),
  );
  for (const folder of was.folders) {
    if (!gone.has(folder.id) || (folder.parentId !== null && gone.has(folder.parentId))) continue;
    kinds.push('folder.delete');
    parts.push(
      trashed.has(folder.id)
        ? `Deleted the folder ${named(was, folder.id)} (it is in Trash)`
        : `Deleted the folder ${named(was, folder.id)}`,
    );
    inverses.push({ op: 'restoreFolder', id: folder.id, name: folder.name });
  }
  return { kinds, parts, inverses };
}
