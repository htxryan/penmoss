/**
 * Agent activity undo: applies inverse operations atomically with `changed_since` guards, and
 * verifies whether an `agentUndone` mark still has live work left to undo.
 */
import { isWithin, type FolderRecord, type SortMode } from '@penmoss/core/workspace';
import {
  deleteFolder,
  moveFolder,
  moveNote,
  NOTEBOOK_MAP,
  readFolderTrash,
  readSettings,
  readWorkspace,
  renameFolder,
  restoreFolder,
  setSetting,
  setSortMode,
  type WorkspaceSnapshot,
} from '@penmoss/model/workspace';
import type * as Y from '@y/y';
import { isPurged } from '../purge';
import type { Inverse } from './diff';

/** The WorkspaceDoc root that marks entries undone: commit → `{ at, by }`. */
export const WORKSPACE_AGENT_UNDONE = 'agentUndone';

export type UndoResult =
  | { readonly ok: true; readonly alreadyUndone: boolean; readonly notice: string | null }
  | {
      readonly ok: false;
      readonly status: 404 | 409 | 422;
      readonly code: string;
      readonly message: string;
    };

const changedSince = (message: string): UndoResult => ({
  ok: false,
  status: 409,
  code: 'changed_since',
  message: `${message} Nothing was undone.`,
});

/**
 * Who undid which commit's change, and when (`agentUndone`), as marked: believed only when
 * nothing of the change is left to undo (`leftToUndo`, #174 delta review).
 */
export function undoneOf(live: Y.Doc, commit: string): { at: number; by: string } | null {
  const value: unknown = live.get(WORKSPACE_AGENT_UNDONE).getAttr(commit);
  if (typeof value !== 'object' || value === null) return null;
  const { at, by } = value as { at?: unknown; by?: unknown };
  return typeof at === 'number' && typeof by === 'string' ? { at, by } : null;
}

/** The order an entry's parts are undone in: notes back first, then folders, made ones last. */
const ORDER: Record<Inverse['op'], number> = {
  noteMove: 0,
  restoreFolder: 1,
  folder: 2,
  rootSort: 3,
  settings: 4,
  deleteFolder: 5,
};

function hasContent(snapshot: WorkspaceSnapshot, folder: FolderRecord): boolean {
  return (
    snapshot.notes.some((note) => note.folderId === folder.id) ||
    snapshot.folders.some((other) => other.parentId === folder.id)
  );
}

/**
 * Applies `inverses` to `doc`, checking each against `doc` as the ones before left it; the first
 * that cannot be applied says why. Run on a copy first, so a refusal changes nothing.
 */
export function applyInverses(
  doc: Y.Doc,
  inverses: readonly Inverse[],
  at: number,
  /** Deleted for good here or at head (A828): never filed again, only said (#174 review). */
  purged: ReadonlySet<string>,
): {
  readonly refused: UndoResult | null;
  readonly notices: string[];
  readonly keptOut: string[];
} {
  const notices: string[] = [];
  const keptOut: string[] = [];
  const gone = (id: string) => purged.has(id) || isPurged(doc, id);
  const sorted = [...inverses].sort((a, b) => ORDER[a.op] - ORDER[b.op]);
  // One read of the workspace while only notes move (each moves itself alone), read again
  // before anything else (#174 merge check: an undo of 100 moves read it 100 times).
  let snapshot = readWorkspace(doc);
  let notesById = new Map(snapshot.notes.map((note) => [note.id, note]));
  let notesMoved = false;
  let otherChanged = false;
  for (const inverse of sorted) {
    if (otherChanged || (notesMoved && inverse.op !== 'noteMove')) {
      snapshot = readWorkspace(doc);
      notesById = new Map(snapshot.notes.map((note) => [note.id, note]));
      notesMoved = otherChanged = false;
    }
    if (inverse.op === 'noteMove') notesMoved = true;
    else otherChanged = true;
    const folderOf = (id: string) => snapshot.folders.find((folder) => folder.id === id);
    switch (inverse.op) {
      case 'deleteFolder': {
        const folder = folderOf(inverse.id);
        if (!folder) {
          // A folder made inside another made one went to Trash with it.
          if (readFolderTrash(doc, at).some((entry) => entry.id === inverse.id)) break;
          return {
            refused: changedSince(`The folder “${inverse.name}” is gone already.`),
            notices,
            keptOut,
          };
        }
        if (folder.name !== inverse.name) {
          return {
            refused: changedSince(
              `The folder “${inverse.name}” was renamed “${folder.name}” since.`,
            ),
            notices,
            keptOut,
          };
        }
        // Made ones inside it go with it; anything else in it keeps it.
        const made = new Set(
          inverses.flatMap((each) => (each.op === 'deleteFolder' ? [each.id] : [])),
        );
        const used =
          snapshot.folders.some(
            (other) =>
              other.parentId === folder.id && !(made.has(other.id) && !hasContent(snapshot, other)),
          ) || snapshot.notes.some((note) => note.folderId === folder.id);
        if (used) {
          return {
            refused: changedSince(
              `The folder “${folder.name}” has notes or folders in it now; delete it yourself if you want it gone.`,
            ),
            notices,
            keptOut,
          };
        }
        deleteFolder(doc, folder.id, null, { now: at });
        break;
      }
      case 'folder': {
        const folder = folderOf(inverse.id);
        if (!folder) {
          return { refused: changedSince('The folder is gone (deleted since).'), notices, keptOut };
        }
        if (inverse.name && folder.name !== inverse.name.now) {
          return {
            refused: changedSince(
              `The folder “${inverse.name.now}” was renamed “${folder.name}” since.`,
            ),
            notices,
            keptOut,
          };
        }
        const place = inverse.place;
        if (
          place &&
          (folder.parentId !== place.nowParent || folder.position !== place.nowPosition)
        ) {
          return {
            refused: changedSince(`The folder “${folder.name}” was moved since.`),
            notices,
            keptOut,
          };
        }
        if (inverse.sort && folder.sortMode !== inverse.sort.now) {
          return {
            refused: changedSince(`The folder “${folder.name}” was sorted differently since.`),
            notices,
            keptOut,
          };
        }
        if (place && place.backParent !== null && !folderOf(place.backParent)) {
          return {
            refused: changedSince(`The folder that “${folder.name}” was in is gone.`),
            notices,
            keptOut,
          };
        }
        if (place && isWithin(snapshot.folders, place.backParent, folder.id)) {
          return {
            refused: changedSince(
              `Moving “${folder.name}” back would put it inside one of its own subfolders.`,
            ),
            notices,
            keptOut,
          };
        }
        if (inverse.name) renameFolder(doc, folder.id, inverse.name.back);
        if (place) moveFolder(doc, folder.id, place.backParent, place.backPosition);
        if (inverse.sort) setSortMode(doc, folder.id, inverse.sort.back);
        break;
      }
      case 'rootSort': {
        if (snapshot.rootSortMode !== inverse.now) {
          return {
            refused: changedSince('The top level was sorted differently since.'),
            notices,
            keptOut,
          };
        }
        setSortMode(doc, null, inverse.back);
        break;
      }
      case 'noteMove': {
        // Deleted for good (A828): never filed again; the rest of the undo goes on.
        if (gone(inverse.id)) {
          keptOut.push(inverse.id);
          break;
        }
        const note = notesById.get(inverse.id);
        // In Trash: never filed again from here.
        if (!note) {
          return {
            refused: changedSince(`“${inverse.title}” is in Trash or gone.`),
            notices,
            keptOut,
          };
        }
        if (note.folderId !== inverse.nowFolder || note.position !== inverse.nowPosition) {
          return { refused: changedSince(`“${inverse.title}” was moved since.`), notices, keptOut };
        }
        if (inverse.backFolder !== null && !folderOf(inverse.backFolder)) {
          return {
            refused: changedSince(`The folder “${inverse.title}” was in is gone.`),
            notices,
            keptOut,
          };
        }
        moveNote(doc, inverse.id, inverse.backFolder, inverse.backPosition);
        break;
      }
      case 'restoreFolder': {
        if (folderOf(inverse.id)) {
          notices.push(`“${inverse.name}” is back already.`);
          break;
        }
        if (!readFolderTrash(doc, at).some((entry) => entry.id === inverse.id)) {
          return {
            refused: changedSince(`“${inverse.name}” is no longer in Trash.`),
            notices,
            keptOut,
          };
        }
        // Notes deleted for good since are not in the tree: Restore skips them (never filed again).
        const restored = restoreFolder(doc, inverse.id, null, { keepOut: gone });
        keptOut.push(...(restored.keptOut ?? []));
        if (restored.refused || !restored.restored) {
          return {
            refused: changedSince(`“${inverse.name}” cannot come back where it was.`),
            notices,
            keptOut,
          };
        }
        const said: string[] = [];
        if (restored.parentGone) {
          said.push('the folder it was in is gone, so it is at the top level');
        }
        if (restored.skipped.length > 0) {
          const one = restored.skipped.length === 1;
          said.push(
            `${restored.skipped.length} ${one ? 'note was' : 'notes were'} moved or deleted since and stayed where ${one ? 'it is' : 'they are'}`,
          );
        }
        if (said.length > 0) notices.push(`Restored “${inverse.name}”: ${said.join('; ')}.`);
        break;
      }
      case 'settings': {
        const live = readSettings(doc, NOTEBOOK_MAP);
        const moved = Object.keys(inverse.base).filter(
          (key) => JSON.stringify(live[key] ?? null) !== JSON.stringify(inverse.base[key] ?? null),
        );
        if (moved.length > 0) {
          return {
            refused: changedSince(`Changed again since: ${moved.join(', ')}.`),
            notices,
            keptOut,
          };
        }
        for (const [key, value] of Object.entries(inverse.set)) {
          setSetting(doc, NOTEBOOK_MAP, key, value === null ? undefined : value);
        }
        break;
      }
    }
  }
  return { refused: null, notices, keptOut };
}

/**
 * The live workspace as one read-only snapshot (#174 merge check): read once per list or undo,
 * so checking a mark decodes nothing per part.
 */
export interface LiveView {
  readonly folders: ReadonlyMap<string, FolderRecord>;
  readonly notes: ReadonlyMap<
    string,
    { readonly folderId: string | null; readonly position: string }
  >;
  /** Notes directly in each folder (null: the top level). */
  readonly notesIn: ReadonlyMap<string | null, number>;
  /** Folders directly in each folder. */
  readonly foldersIn: ReadonlyMap<string | null, readonly FolderRecord[]>;
  readonly rootSortMode: SortMode;
  readonly trashedFolders: ReadonlySet<string>;
  readonly settings: Readonly<Record<string, unknown>>;
  /** Deleted for good here or at head. */
  readonly purged: ReadonlySet<string>;
}

export function liveView(live: Y.Doc, at: number, purged: ReadonlySet<string>): LiveView {
  const snapshot = readWorkspace(live);
  const notesIn = new Map<string | null, number>();
  for (const note of snapshot.notes) {
    notesIn.set(note.folderId, (notesIn.get(note.folderId) ?? 0) + 1);
  }
  const foldersIn = new Map<string | null, FolderRecord[]>();
  for (const folder of snapshot.folders) {
    const list = foldersIn.get(folder.parentId) ?? [];
    list.push(folder);
    foldersIn.set(folder.parentId, list);
  }
  return {
    folders: new Map(snapshot.folders.map((folder) => [folder.id, folder])),
    notes: new Map(snapshot.notes.map((note) => [note.id, note])),
    notesIn,
    foldersIn,
    rootSortMode: snapshot.rootSortMode,
    trashedFolders: new Set(readFolderTrash(live, at).map((entry) => entry.id)),
    settings: readSettings(live, NOTEBOOK_MAP),
    purged,
  };
}

/** Bytes as hex, for a cache key. */
export function hex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

/** Whether `folder` is inside `ancestor` (or is it), by the view's parents. */
function within(view: LiveView, ancestor: string | null, folder: string): boolean {
  for (let at = ancestor, steps = 0; at !== null && steps <= view.folders.size; steps++) {
    if (at === folder) return true;
    at = view.folders.get(at)?.parentId ?? null;
  }
  return false;
}

/**
 * Whether one part of an undo would still change something: it is as the agent left it and
 * its inverse would apply (`applyInverses`' own conditions, read from the view). Where that
 * cannot be told for sure (a folder restore), it counts as left: a mark is believed only when
 * nothing is.
 */
function partLeft(view: LiveView, inverse: Inverse, inverses: readonly Inverse[]): boolean {
  switch (inverse.op) {
    case 'deleteFolder': {
      const folder = view.folders.get(inverse.id);
      if (!folder || folder.name !== inverse.name) return false;
      const made = new Set(
        inverses.flatMap((each) => (each.op === 'deleteFolder' ? [each.id] : [])),
      );
      const usedBy = (view.foldersIn.get(folder.id) ?? []).some(
        (other) =>
          !(
            made.has(other.id) &&
            (view.notesIn.get(other.id) ?? 0) === 0 &&
            !view.foldersIn.get(other.id)?.length
          ),
      );
      return !usedBy && (view.notesIn.get(folder.id) ?? 0) === 0;
    }
    case 'folder': {
      const folder = view.folders.get(inverse.id);
      if (!folder) return false;
      if (inverse.name && folder.name !== inverse.name.now) return false;
      const place = inverse.place;
      if (place && (folder.parentId !== place.nowParent || folder.position !== place.nowPosition)) {
        return false;
      }
      if (inverse.sort && folder.sortMode !== inverse.sort.now) return false;
      if (place && place.backParent !== null && !view.folders.has(place.backParent)) return false;
      if (place && within(view, place.backParent, folder.id)) return false;
      return (
        (inverse.name !== undefined && inverse.name.now !== inverse.name.back) ||
        (place !== undefined &&
          (place.nowParent !== place.backParent || place.nowPosition !== place.backPosition)) ||
        (inverse.sort !== undefined && inverse.sort.now !== inverse.sort.back)
      );
    }
    case 'rootSort':
      return view.rootSortMode === inverse.now && inverse.now !== inverse.back;
    case 'noteMove': {
      if (view.purged.has(inverse.id)) return false;
      const note = view.notes.get(inverse.id);
      if (!note || note.folderId !== inverse.nowFolder || note.position !== inverse.nowPosition) {
        return false;
      }
      if (inverse.backFolder !== null && !view.folders.has(inverse.backFolder)) return false;
      return (
        inverse.nowFolder !== inverse.backFolder || inverse.nowPosition !== inverse.backPosition
      );
    }
    case 'restoreFolder':
      return !view.folders.has(inverse.id) && view.trashedFolders.has(inverse.id);
    case 'settings': {
      const same = (key: string, value: unknown) =>
        JSON.stringify(view.settings[key] ?? null) === JSON.stringify(value ?? null);
      if (!Object.keys(inverse.base).every((key) => same(key, inverse.base[key]))) return false;
      return Object.entries(inverse.set).some(([key, value]) => !same(key, value));
    }
  }
}

/**
 * Whether undoing `inverses` would still change something (#174 delta review): one part that
 * is as the agent left it is enough. An entry's `agentUndone` mark counts only when nothing is:
 * an agent can write a mark (its own, "by Ryan") into its log, so the mark alone never says a
 * change was undone. Checked against one snapshot (#174 merge check), nothing decoded per part.
 */
export function leftToUndo(view: LiveView, inverses: readonly Inverse[]): boolean {
  return inverses.some((inverse) => partLeft(view, inverse, inverses));
}
