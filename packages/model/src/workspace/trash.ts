/**
 * Folder Trash in the WorkspaceDoc (T42, A560, A83): a deleted folder, its subfolders and its
 * notes' places are kept in `folderTrash` for FOLDER_TRASH_DAYS, so restoring puts them back.
 */
import {
  compareOrder,
  folderFallback,
  isWithin,
  keyBetween,
  type Fallback,
  type GoneFolder,
  type SortMode,
} from '@penmoss/core/workspace';
import { isRecord, stringOrNull } from '@penmoss/core/guards';
import * as Y from '@y/y';
import { AI_DESCRIPTION_ATTR } from '../note';
import {
  aiOf,
  child,
  endPosition,
  KEY_FLOOR_ATTR,
  KEY_INHERIT_ATTR,
  KEY_PREFIX_ATTR,
  keyAttrsOf,
  readWorkspace,
  type RegistryEntry,
  sortMode,
  WORKSPACE_FOLDERS,
  WORKSPACE_NOTES,
  WorkspaceError,
} from '.';

const WORKSPACE_FOLDER_TRASH = 'folderTrash';
/** How long a deleted folder can be restored, as a deleted note (A83). */
export const FOLDER_TRASH_DAYS = 30;
const FOLDER_TRASH_MS = FOLDER_TRASH_DAYS * 24 * 60 * 60 * 1000;

/** A folder in Trash as the apps list it. */
export interface TrashedFolder {
  readonly id: string;
  readonly name: string;
  /** Where it was; restoring it there, or at the top level if that folder is gone. */
  readonly parentId: string | null;
  readonly deletedAt: number;
  /** Who deleted it, when the delete said (the server says for every actor); else null. */
  readonly deletedBy: FolderDeleter | null;
  /** Its subfolders, at any depth. */
  readonly folders: number;
  /** The notes it and its subfolders held. */
  readonly notes: number;
}

interface TrashedFolderRecord {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly position: string;
  readonly sortMode: SortMode;
  /** Its subfolders and notes shared one Manual order (T62 item 6). */
  readonly together?: true;
  readonly aiDescription?: 'on' | 'off';
  readonly keyPrefix?: string;
  readonly keyFloor?: number;
  readonly keyInherit?: boolean;
}

interface TrashedNoteRecord {
  readonly id: string;
  /** Where it was: the deleted folder or one of its subfolders. */
  readonly folderId: string;
  readonly position: string;
  /** Where the delete put it; a note no longer there was moved since and stays put. */
  readonly movedTo: string | null;
  readonly movedPosition: string;
}

function trashedFolders(value: unknown): TrashedFolderRecord[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).flatMap((item) => {
    const id = stringOrNull(item['id']);
    if (!id) return [];
    return [
      {
        id,
        name: stringOrNull(item['name']) ?? 'Untitled folder',
        parentId: stringOrNull(item['parentId']),
        position: stringOrNull(item['position']) ?? 'a0',
        sortMode: sortMode(item['sortMode']),
        ...(item['together'] === true ? { together: true as const } : {}),
        ...aiOf(item[AI_DESCRIPTION_ATTR]),
        ...keyAttrsOf(item[KEY_PREFIX_ATTR], item[KEY_FLOOR_ATTR], item[KEY_INHERIT_ATTR]),
      },
    ];
  });
}

function trashedNotes(value: unknown): TrashedNoteRecord[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).flatMap((item) => {
    const id = stringOrNull(item['id']);
    const folderId = stringOrNull(item['folderId']);
    if (!id || !folderId) return [];
    return [
      {
        id,
        folderId,
        position: stringOrNull(item['position']) ?? 'a0',
        movedTo: stringOrNull(item['movedTo']),
        movedPosition: stringOrNull(item['movedPosition']) ?? 'a0',
      },
    ];
  });
}

/** The notes that went to Trash with a folder (PEN-311 item 5), by id: restoring it brings them. */
const WITH_NOTES_ATTR = 'trashedNotes';

function notesTrashedWith(record: Y.Node): string[] {
  const value: unknown = record.getAttr(WITH_NOTES_ATTR);
  if (!Array.isArray(value)) return [];
  return value.flatMap((id) => (typeof id === 'string' && id !== '' ? [id] : []));
}

/**
 * A Trash record's key for one note it lists beside `notes` (A675): the server listed a note it
 * moved up later under a key of its own. `deleteFolder` writes its notes as one list.
 */
const TRASHED_NOTE_PREFIX = 'note:';

/**
 * The notes a Trash record lists: its `notes` list, and each note listed under a key of its own
 * (A675), which wins over the list for the same note. Older records hold only the list.
 */
function trashedNotesOf(record: Y.Node): TrashedNoteRecord[] {
  const byId = new Map(trashedNotes(record.getAttr('notes')).map((note) => [note.id, note]));
  for (const [key, value] of record.attrEntries()) {
    const name = String(key);
    if (!name.startsWith(TRASHED_NOTE_PREFIX) || !isRecord(value)) continue;
    const [note] = trashedNotes([{ ...value, id: name.slice(TRASHED_NOTE_PREFIX.length) }]);
    if (note) byId.set(note.id, note);
  }
  return [...byId.values()];
}

/**
 * A Trash record's key for one folder it lists beside `folders` (A757): a folder made on a device
 * under a folder another device deleted, which the server's repair moved up to the nearest folder
 * still there (`movedTo`), or kept in Trash with the record (`trashed`). Read, never written now.
 */
const TRASHED_FOLDER_PREFIX = 'folder:';

interface KeyedFolderRecord extends TrashedFolderRecord {
  /** In Trash with the record's folder; else moved up to `movedTo`. */
  readonly trashed: boolean;
  readonly movedTo: string | null;
  readonly movedPosition: string;
}

function keyedFoldersOf(record: Y.Node): KeyedFolderRecord[] {
  const out: KeyedFolderRecord[] = [];
  for (const [key, value] of record.attrEntries()) {
    const name = String(key);
    if (!name.startsWith(TRASHED_FOLDER_PREFIX) || !isRecord(value)) continue;
    const [folder] = trashedFolders([{ ...value, id: name.slice(TRASHED_FOLDER_PREFIX.length) }]);
    if (!folder) continue;
    out.push({
      ...folder,
      trashed: value['trashed'] === true,
      movedTo: stringOrNull(value['movedTo']),
      movedPosition: stringOrNull(value['movedPosition']) ?? 'a0',
    });
  }
  return out;
}

/** The subfolders a Trash record holds: its `folders` list and those put in Trash with it later. */
function trashedFoldersOf(record: Y.Node): TrashedFolderRecord[] {
  const byId = new Map(trashedFolders(record.getAttr('folders')).map((f) => [f.id, f]));
  for (const folder of keyedFoldersOf(record)) if (folder.trashed) byId.set(folder.id, folder);
  return [...byId.values()];
}

/** The folders Trash remembers, for `fallbackFolder`: each deleted folder and its subfolders. */
function goneFolders(doc: Y.Doc): GoneFolder[] {
  const out: GoneFolder[] = [];
  for (const [id, value] of doc.get(WORKSPACE_FOLDER_TRASH).attrEntries()) {
    if (!(value instanceof Y.Node)) continue;
    out.push({ id: String(id), parentId: stringOrNull(value.getAttr('parent')) });
    for (const folder of trashedFoldersOf(value)) {
      out.push({ id: folder.id, parentId: folder.parentId });
    }
  }
  return out;
}

/**
 * Where to file something meant for `folderId`: that folder, else the nearest one above it still
 * in the tree, else the top level; refused when Trash no longer remembers a folder on the way up.
 */
export function fallbackFolder(doc: Y.Doc, folderId: string | null): Fallback {
  return folderFallback(readWorkspace(doc).folders, goneFolders(doc), folderId);
}

/** Drops folders deleted more than FOLDER_TRASH_DAYS ago (inside the caller's transaction). */
function purgeFolderTrash(doc: Y.Doc, now: number): void {
  const trash = doc.get(WORKSPACE_FOLDER_TRASH);
  for (const [id, value] of [...trash.attrEntries()]) {
    const deletedAt: unknown = value instanceof Y.Node ? value.getAttr('deletedAt') : null;
    if (typeof deletedAt !== 'number' || now - deletedAt > FOLDER_TRASH_MS) {
      trash.deleteAttr(String(id));
    }
  }
}

/**
 * Deletes a folder and its subfolders. Their notes still filed move up to the deleted folder's
 * parent. The folder goes to Trash (T42, A560) with its subfolders, their order and sort, and
 * where each note was, so `restoreFolder` can put it all back for FOLDER_TRASH_DAYS. `by` names
 * who deleted it, for the Trash list. `trashedNotes` are the notes the caller moved to Trash
 * with it (Move to Trash, PEN-311 item 5): the record keeps their ids, so a restore names them.
 */
export function deleteFolder(
  doc: Y.Doc,
  id: string,
  origin: unknown = null,
  options: {
    readonly now?: number;
    readonly by?: FolderDeleter | null;
    readonly trashedNotes?: readonly string[];
  } = {},
): void {
  const snapshot = readWorkspace(doc);
  const target = snapshot.folders.find((folder) => folder.id === id);
  if (!target) throw new WorkspaceError('No such folder');
  const doomed = snapshot.folders.filter((folder) => isWithin(snapshot.folders, folder.id, id));
  const doomedIds = new Set(doomed.map((folder) => folder.id));
  // The parent may be gone, deleted on another device: the tree shows the folder at the top then.
  const destination =
    target.parentId !== null &&
    !doomedIds.has(target.parentId) &&
    child(doc, WORKSPACE_FOLDERS, target.parentId)
      ? target.parentId
      : null;
  // The notes keep their manual order: the folder's own first, then each subfolder's, depth first.
  const moving: RegistryEntry[] = [];
  const visit = (folderId: string) => {
    moving.push(...snapshot.notes.filter((note) => note.folderId === folderId).sort(compareOrder));
    for (const sub of doomed.filter((folder) => folder.parentId === folderId).sort(compareOrder)) {
      if (sub.id !== id) visit(sub.id);
    }
  };
  visit(id);
  const now = options.now ?? Date.now();
  doc.transact(() => {
    purgeFolderTrash(doc, now);
    const notes: TrashedNoteRecord[] = [];
    let last = endPosition(doc, destination, 'notes');
    for (const note of moving) {
      const entry = child(doc, WORKSPACE_NOTES, note.id);
      entry?.setAttr('folder', destination);
      entry?.setAttr('position', last);
      notes.push({
        id: note.id,
        folderId: note.folderId ?? id,
        position: note.position,
        movedTo: destination,
        movedPosition: last,
      });
      last = keyBetween(last, null);
    }
    const record = new Y.Node();
    doc.get(WORKSPACE_FOLDER_TRASH).setAttr(id, record);
    record.setAttr('name', target.name);
    record.setAttr('parent', target.parentId);
    record.setAttr('position', target.position);
    record.setAttr('sortMode', target.sortMode);
    if (target.together) record.setAttr('together', true);
    if (target.aiDescription) record.setAttr(AI_DESCRIPTION_ATTR, target.aiDescription);
    if (target.keyPrefix) record.setAttr(KEY_PREFIX_ATTR, target.keyPrefix);
    if (target.keyFloor) record.setAttr(KEY_FLOOR_ATTR, target.keyFloor);
    if (target.keyInherit === false) record.setAttr(KEY_INHERIT_ATTR, false);
    record.setAttr('deletedAt', now);
    record.setAttr('deletedBy', options.by?.label ?? null);
    record.setAttr('deletedByKind', options.by?.kind ?? null);
    record.setAttr(
      'folders',
      doomed
        .filter((folder) => folder.id !== id)
        .map((folder) => ({
          id: folder.id,
          name: folder.name,
          parentId: folder.parentId,
          position: folder.position,
          sortMode: folder.sortMode,
          ...(folder.together ? { together: true } : {}),
          ...(folder.aiDescription ? { aiDescription: folder.aiDescription } : {}),
          ...(folder.keyPrefix ? { [KEY_PREFIX_ATTR]: folder.keyPrefix } : {}),
          ...(folder.keyFloor ? { [KEY_FLOOR_ATTR]: folder.keyFloor } : {}),
          ...(folder.keyInherit === false ? { [KEY_INHERIT_ATTR]: false } : {}),
        })),
    );
    record.setAttr('notes', notes);
    if (options.trashedNotes?.length) record.setAttr(WITH_NOTES_ATTR, [...options.trashedNotes]);
    for (const folderId of doomedIds) doc.get(WORKSPACE_FOLDERS).deleteAttr(folderId);
  }, origin);
}

/** Folders in Trash, newest first: those deleted in the last FOLDER_TRASH_DAYS. */
export function readFolderTrash(doc: Y.Doc, now: number = Date.now()): TrashedFolder[] {
  const out: TrashedFolder[] = [];
  for (const [id, value] of doc.get(WORKSPACE_FOLDER_TRASH).attrEntries()) {
    if (!(value instanceof Y.Node)) continue;
    const deletedAt: unknown = value.getAttr('deletedAt');
    if (typeof deletedAt !== 'number' || now - deletedAt > FOLDER_TRASH_MS) continue;
    out.push({
      id: String(id),
      name: stringOrNull(value.getAttr('name')) ?? 'Untitled folder',
      parentId: stringOrNull(value.getAttr('parent')),
      deletedAt,
      deletedBy: deleterOf(value),
      folders: trashedFoldersOf(value).length,
      notes: trashedNotesOf(value).length + notesTrashedWith(value).length,
    });
  }
  return out.sort((a, b) => b.deletedAt - a.deletedAt || a.id.localeCompare(b.id));
}

/** Who deleted a folder: a device or an agent, by the name the apps show. */
export interface FolderDeleter {
  readonly label: string;
  readonly kind: 'agent' | 'device';
}

function deleterOf(record: Y.Node): FolderDeleter | null {
  const label = stringOrNull(record.getAttr('deletedBy'));
  if (label === null) return null;
  return { label, kind: record.getAttr('deletedByKind') === 'device' ? 'device' : 'agent' };
}

/** What `restoreFolder` did. */
export interface FolderRestore {
  /** False: the folder was not in Trash (restored already, or purged). */
  readonly restored: boolean;
  /**
   * The folder it was in is gone, so it came back in the nearest folder above it (`parentId`),
   * or at the top level.
   */
  readonly parentGone: boolean;
  /** Where it came back (null: the top level). */
  readonly parentId?: string | null;
  /** Notes put back where they were. */
  readonly notes: number;
  /** Notes moved, deleted or gone since the delete: they stay where they are now. */
  readonly skipped: readonly string[];
  /**
   * Notes that went to Trash with the folder (PEN-311 item 5), for the caller to bring back from
   * Trash now that their folder is back.
   */
  readonly trashedNotes: readonly string[];
  /**
   * Not restored: the folder it was in is gone and Trash no longer remembers where that was
   * (`fallbackFolder` refused), so no place is known.
   */
  readonly refused?: true;
  /**
   * Notes the caller kept out (`keepOut`): a git notebook's notes deleted for good (A828), whose
   * ids must never be filed again (#174 review). They stay out of the tree.
   */
  readonly keptOut?: readonly string[];
}

/**
 * Brings a folder back from Trash (T42, A560) with its subfolders, their order and sort,
 * into the folder it was in (the top level if that folder is gone). Each of its notes comes
 * back too, unless it was moved or deleted since: a note no longer where the delete put it
 * stays where it is now (`skipped`). Idempotent: a folder not in Trash restores nothing.
 */
export function restoreFolder(
  doc: Y.Doc,
  id: string,
  origin: unknown = null,
  options: { readonly keepOut?: (noteId: string) => boolean } = {},
): FolderRestore {
  const nothing = { restored: false, parentGone: false, notes: 0, skipped: [], trashedNotes: [] };
  const record = child(doc, WORKSPACE_FOLDER_TRASH, id);
  if (!record) return nothing;
  const snapshot = readWorkspace(doc);
  const exists = new Set(snapshot.folders.map((folder) => folder.id));
  if (exists.has(id)) {
    doc.transact(() => doc.get(WORKSPACE_FOLDER_TRASH).deleteAttr(id), origin);
    return nothing;
  }
  const recordedParent = stringOrNull(record.getAttr('parent'));
  const parentGone = recordedParent !== null && !exists.has(recordedParent);
  let parentId = parentGone ? null : recordedParent;
  if (parentGone) {
    const place = folderFallback(snapshot.folders, goneFolders(doc), recordedParent);
    if ('refused' in place) return { ...nothing, refused: true };
    parentId = place.folderId;
  }
  const top: TrashedFolderRecord = {
    id,
    name: stringOrNull(record.getAttr('name')) ?? 'Untitled folder',
    parentId,
    position: stringOrNull(record.getAttr('position')) ?? 'a0',
    sortMode: sortMode(record.getAttr('sortMode')),
    ...(record.getAttr('together') === true ? { together: true as const } : {}),
    ...aiOf(record.getAttr(AI_DESCRIPTION_ATTR)),
    ...keyAttrsOf(
      record.getAttr(KEY_PREFIX_ATTR),
      record.getAttr(KEY_FLOOR_ATTR),
      record.getAttr(KEY_INHERIT_ATTR),
    ),
  };
  const subfolders = trashedFoldersOf(record).filter((folder) => !exists.has(folder.id));
  // Folders the server's repair moved up out of this one: back in it, unless moved since.
  const movedUp = keyedFoldersOf(record).filter((folder) => !folder.trashed);
  const coming = new Set([id, ...subfolders.map((folder) => folder.id)]);
  const notes = trashedNotesOf(record);
  const trashedNotes = notesTrashedWith(record);
  const current = new Map(snapshot.notes.map((note) => [note.id, note]));
  let restoredNotes = 0;
  const skipped: string[] = [];
  const keptOut: string[] = [];
  doc.transact(() => {
    for (const folder of [top, ...subfolders]) {
      const node = new Y.Node();
      doc.get(WORKSPACE_FOLDERS).setAttr(folder.id, node);
      node.setAttr('name', folder.name);
      // A folder put in Trash with it later whose own folder is not coming back: in this one.
      const parent =
        folder.id === id || folder.parentId === null || coming.has(folder.parentId)
          ? folder.parentId
          : exists.has(folder.parentId)
            ? folder.parentId
            : id;
      node.setAttr('parent', parent);
      node.setAttr('position', folder.position);
      node.setAttr('sortMode', folder.sortMode);
      if (folder.together) node.setAttr('together', true);
      if (folder.aiDescription) node.setAttr(AI_DESCRIPTION_ATTR, folder.aiDescription);
      if (folder.keyPrefix) node.setAttr(KEY_PREFIX_ATTR, folder.keyPrefix);
      if (folder.keyFloor) node.setAttr(KEY_FLOOR_ATTR, folder.keyFloor);
      if (folder.keyInherit === false) node.setAttr(KEY_INHERIT_ATTR, false);
    }
    for (const note of notes) {
      if (options.keepOut?.(note.id)) {
        keptOut.push(note.id);
        continue;
      }
      const now = current.get(note.id);
      const entry = child(doc, WORKSPACE_NOTES, note.id);
      if (!now || !entry || now.folderId !== note.movedTo || now.position !== note.movedPosition) {
        skipped.push(note.id);
        continue;
      }
      entry.setAttr('folder', note.folderId);
      entry.setAttr('position', note.position);
      restoredNotes += 1;
    }
    for (const folder of movedUp) {
      const node = child(doc, WORKSPACE_FOLDERS, folder.id);
      if (!node || !coming.has(folder.parentId ?? '')) continue;
      if (stringOrNull(node.getAttr('parent')) !== folder.movedTo) continue;
      if (stringOrNull(node.getAttr('position')) !== folder.movedPosition) continue;
      node.setAttr('parent', folder.parentId);
      node.setAttr('position', folder.position);
    }
    doc.get(WORKSPACE_FOLDER_TRASH).deleteAttr(id);
  }, origin);
  return {
    restored: true,
    parentGone,
    parentId,
    notes: restoredNotes,
    skipped,
    trashedNotes,
    ...(options.keepOut ? { keptOut } : {}),
  };
}
