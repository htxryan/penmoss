/**
 * The WorkspaceDoc's Yjs document (A1, T7): folder tree, note registry,
 * ordering and settings. Each folder and note entry is a nested
 * node whose fields merge independently, so a rename on one device and a
 * move on another both survive. Readers build the tree with
 * `@penmoss/core/workspace`, which resolves concurrent-move cycles without
 * writing anything (A17).
 *
 * - `folders`: folderId → { name, parent, position, sortMode, together?, aiDescription? } (`together: true` once
 *   its subfolders and notes share one Manual order, T62 item 6). A `notebook` flag left from
 *   T43's notebooks inside a workspace is ignored (A1449).
 * - `notes`: noteId → { folder, position, path }
 * - `root`: { sortMode, together? } for the top level
 * - `folderTrash`: folderId → a deleted folder, kept for FOLDER_TRASH_DAYS so it can be
 *   restored with its subfolders and its notes (T42, A560)
 * - `tagDescriptions`: tag (its full path, `project/penmoss`) → what it means, as text (PEN-68).
 *   A plain string per tag, so each tag's description merges on its own (the last edit wins);
 *   an empty description is no entry.
 * - `propertySchema`: property name → `{ type, options? }` (PEN-267, B6): the type the notebook
 *   gives that name, and Select's and Multi-select's options with their colours. One JSON value
 *   per name, so each name merges on its own (the last edit wins).
 * - `settings`: `<map>/<key>` → JSON value (keybindings, theme, time zone, capture default…),
 *   where `<map>` is `notebook`, `device` or a platform's own copy. Flat on purpose: a lazily
 *   created node per map would be one map entry, so two devices writing a map's first setting
 *   concurrently would each create one and the losing device's whole node (every key) would vanish.
 *
 * Folder Trash is in `./workspace-trash` and the settings in `./workspace-settings`; this module
 * re-exports both.
 */
import {
  compareOrder,
  isOrderKey,
  isWithin,
  keyBetween,
  SORT_MODES,
  type FolderRecord,
  type SortMode,
} from '@penmoss/core/workspace';
import { journalFolderId, journalLevels, type PeriodKind } from '@penmoss/core/periodic';
import { cleanTagDescription, normaliseTag } from '@penmoss/core/tags';
import {
  isChoiceType,
  propertyNameProblem,
  readSchemaEntry,
  withOptions,
  type PropertySchema,
  type PropertySchemaEntry,
} from '@penmoss/core/properties';
import { parseAiSetting } from '@penmoss/core/ai-description';
import { MAX_KEY_NUMBER, normaliseKeyPrefix, parseNoteKey } from '@penmoss/core/keys';
import { AI_DESCRIPTION_ATTR } from '../note';
import * as Y from '@y/y';
import { ModelError } from '../errors';
import { stringOrNull } from '@penmoss/core/guards';

export const WORKSPACE_FOLDERS = 'folders';
export const WORKSPACE_NOTES = 'notes';
const WORKSPACE_ROOT = 'root';
/** Each tag's description, by its full path (PEN-68). */
const WORKSPACE_TAG_DESCRIPTIONS = 'tagDescriptions';
/** Each property name's type and options (PEN-267). */
const WORKSPACE_PROPERTY_SCHEMA = 'propertySchema';
/** The WorkspaceDoc's key in the local NoteStore (A7); never a note id (those are ULIDs). */
export const WORKSPACE_RECORD_KEY = 'workspace';

export interface RegistryEntry {
  readonly id: string;
  readonly folderId: string | null;
  readonly position: string;
  /** Assigned once by the git mirror (A10); null until then. */
  readonly path: string | null;
}

export interface WorkspaceSnapshot {
  readonly folders: FolderRecord[];
  readonly notes: RegistryEntry[];
  readonly rootSortMode: SortMode;
  /** The top level's folders and notes share one Manual order (T62 item 6); absent until then. */
  readonly rootTogether?: true;
  /** Each described tag's description (PEN-68); absent while no tag has one. */
  readonly tagDescriptions?: Readonly<Record<string, string>>;
  /** Each property name's type and options (PEN-267); absent while the schema is empty. */
  readonly propertySchema?: PropertySchema;
}

export class WorkspaceError extends ModelError<'invalid_workspace'> {
  constructor(message: string) {
    super('invalid_workspace', message, 'WorkspaceError');
  }
}

/** A stored sort mode, or the default. */
export const sortMode = (value: unknown): SortMode =>
  SORT_MODES.includes(value as SortMode) ? (value as SortMode) : 'manual';

export const KEY_PREFIX_ATTR = 'keyPrefix';
export const KEY_FLOOR_ATTR = 'keyFloor';
export const KEY_INHERIT_ATTR = 'keyInherit';

/** A folder's AI Descriptions value (PEN-161), as a record spreads it: absent for Inherit. */
export const aiOf = (value: unknown): { aiDescription?: 'on' | 'off' } => {
  const ai = parseAiSetting(value);
  return ai === 'inherit' ? {} : { aiDescription: ai };
};

/** A folder's key counter attrs, as a record spreads them: absent when no prefix is set. */
export const keyAttrsOf = (
  prefixRaw: unknown,
  floorRaw: unknown,
  inheritRaw: unknown,
): { keyPrefix?: string; keyFloor?: number; keyInherit?: boolean } => {
  const prefix = typeof prefixRaw === 'string' ? normaliseKeyPrefix(prefixRaw) : null;
  if (!prefix) return {};
  const floor =
    typeof floorRaw === 'number' &&
    Number.isSafeInteger(floorRaw) &&
    floorRaw >= 0 &&
    floorRaw <= MAX_KEY_NUMBER
      ? floorRaw
      : 0;
  return {
    keyPrefix: prefix,
    ...(floor > 0 ? { keyFloor: floor } : {}),
    ...(inheritRaw === false ? { keyInherit: false } : {}),
  };
};

export function child(doc: Y.Doc, root: string, id: string): Y.Node | null {
  const value: unknown = doc.get(root).getAttr(id);
  return value instanceof Y.Node ? value : null;
}

/** The folder the registry files `noteId` in, read alone: null when at the top or not registered. */
export function noteFolderOf(doc: Y.Doc, noteId: string): string | null {
  return stringOrNull(child(doc, WORKSPACE_NOTES, noteId)?.getAttr('folder'));
}

/** Every folder: what a change to one note needs, without reading every note's entry too. */
export function readFolders(doc: Y.Doc): FolderRecord[] {
  const folders: FolderRecord[] = [];
  for (const [id, value] of doc.get(WORKSPACE_FOLDERS).attrEntries()) {
    if (!(value instanceof Y.Node)) continue;
    folders.push({
      id: String(id),
      name: stringOrNull(value.getAttr('name')) ?? 'Untitled folder',
      parentId: stringOrNull(value.getAttr('parent')),
      position: stringOrNull(value.getAttr('position')) ?? 'a0',
      sortMode: sortMode(value.getAttr('sortMode')),
      // Only once a note is placed among its folders (T62 item 6): until then, folders first.
      ...(value.getAttr('together') === true ? { together: true as const } : {}),
      ...aiOf(value.getAttr(AI_DESCRIPTION_ATTR)),
      ...keyAttrsOf(
        value.getAttr(KEY_PREFIX_ATTR),
        value.getAttr(KEY_FLOOR_ATTR),
        value.getAttr(KEY_INHERIT_ATTR),
      ),
    });
  }
  return folders;
}

/** Whether the notebook has this folder. */
export const hasFolder = (doc: Y.Doc, id: string): boolean =>
  child(doc, WORKSPACE_FOLDERS, id) !== null;

function entryOf(id: string, node: Y.Node): RegistryEntry {
  return {
    id,
    folderId: stringOrNull(node.getAttr('folder')),
    position: stringOrNull(node.getAttr('position')) ?? 'a0',
    path: stringOrNull(node.getAttr('path')),
  };
}

/** One note's entry in the registry, read alone; null when it has none. */
export function noteEntry(doc: Y.Doc, noteId: string): RegistryEntry | null {
  const node = child(doc, WORKSPACE_NOTES, noteId);
  return node && entryOf(noteId, node);
}

export function readWorkspace(doc: Y.Doc): WorkspaceSnapshot {
  const folders = readFolders(doc);
  const notes: RegistryEntry[] = [];
  for (const [id, value] of doc.get(WORKSPACE_NOTES).attrEntries()) {
    if (value instanceof Y.Node) notes.push(entryOf(String(id), value));
  }
  const root = doc.get(WORKSPACE_ROOT);
  const described = readTagDescriptions(doc);
  const schema = readPropertySchema(doc);
  return {
    folders,
    notes,
    rootSortMode: sortMode(root.getAttr('sortMode')),
    ...(root.getAttr('together') === true ? { rootTogether: true as const } : {}),
    ...(Object.keys(described).length > 0 ? { tagDescriptions: described } : {}),
    ...(Object.keys(schema).length > 0 ? { propertySchema: schema } : {}),
  };
}

/** The notebook's property schema (PEN-267): each named property's type and options. */
export function readPropertySchema(doc: Y.Doc): Record<string, PropertySchemaEntry> {
  const out: Record<string, PropertySchemaEntry> = {};
  for (const [name, value] of doc.get(WORKSPACE_PROPERTY_SCHEMA).attrEntries()) {
    const entry = readSchemaEntry(value);
    if (entry) out[String(name)] = entry;
  }
  return out;
}

/**
 * Sets what the schema says of property `name` (its type, and a choice's options in order);
 * null removes it, so the name's type is read from each value again. Throws WorkspaceError for a
 * name that can't be a property's.
 */
export function setPropertySchemaEntry(
  doc: Y.Doc,
  name: string,
  entry: PropertySchemaEntry | null,
  origin: unknown = null,
): void {
  if (propertyNameProblem(name) !== null) throw new WorkspaceError('Not a property name');
  const map = doc.get(WORKSPACE_PROPERTY_SCHEMA);
  const kept = entry === null ? null : readSchemaEntry(entry);
  const current: unknown = map.getAttr(name);
  if (JSON.stringify(current ?? null) === JSON.stringify(kept)) return;
  doc.transact(() => {
    if (kept === null) map.deleteAttr(name);
    else map.setAttr(name, kept);
  }, origin);
}

/**
 * Makes each of `values` an option of `name`'s Select or Multi-select, when the schema has it as
 * one (a value set in a note, by an agent or by an import, B6). True when options were added.
 */
export function addPropertyOptions(
  doc: Y.Doc,
  name: string,
  values: readonly string[],
  origin: unknown = null,
): boolean {
  const entry = readSchemaEntry(doc.get(WORKSPACE_PROPERTY_SCHEMA).getAttr(name));
  if (!entry || !isChoiceType(entry.type)) return false;
  const next = withOptions(entry, values);
  if (next === entry) return false;
  setPropertySchemaEntry(doc, name, next, origin);
  return true;
}

/** Each described tag's description (PEN-68), by the tag's full path. */
export function readTagDescriptions(doc: Y.Doc): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [tag, value] of doc.get(WORKSPACE_TAG_DESCRIPTIONS).attrEntries()) {
    if (typeof value === 'string' && value.trim() !== '') out[String(tag)] = value;
  }
  return out;
}

/**
 * Sets what `tag` means (PEN-68), as typed (cut to `TAG_DESCRIPTION_MAX`); a description with no
 * text removes the entry. Throws WorkspaceError for a name that is not a tag's canonical form.
 */
export function setTagDescription(
  doc: Y.Doc,
  tag: string,
  text: string,
  origin: unknown = null,
): void {
  if (normaliseTag(tag) !== tag) throw new WorkspaceError('Not a tag');
  const kept = cleanTagDescription(text);
  const map = doc.get(WORKSPACE_TAG_DESCRIPTIONS);
  if ((map.getAttr(tag) ?? null) === kept) return;
  doc.transact(() => {
    if (kept === null) map.deleteAttr(tag);
    else map.setAttr(tag, kept);
  }, origin);
}

/**
 * An order key after every current sibling folder of `parentId` (or note, for `kind` 'notes').
 * Reads only each entry's parent and position, never the whole workspace: a note is made this way,
 * and at 10,000 notes a whole read for each made a run of creates quadratic (A1791).
 */
export function endPosition(
  doc: Y.Doc,
  parentId: string | null,
  kind: 'folders' | 'notes',
): string {
  const parentAttr = kind === 'folders' ? 'parent' : 'folder';
  let last: string | null = null;
  for (const [, value] of doc
    .get(kind === 'folders' ? WORKSPACE_FOLDERS : WORKSPACE_NOTES)
    .attrEntries()) {
    if (!(value instanceof Y.Node)) continue;
    if (stringOrNull(value.getAttr(parentAttr)) !== parentId) continue;
    const position = stringOrNull(value.getAttr('position')) ?? 'a0';
    if ((last === null || position > last) && isOrderKey(position)) last = position;
  }
  return keyBetween(last, null);
}

export function createFolder(
  doc: Y.Doc,
  folder: {
    id: string;
    name: string;
    parentId: string | null;
    position?: string;
  },
  origin: unknown = null,
): void {
  if (folder.parentId !== null && !child(doc, WORKSPACE_FOLDERS, folder.parentId)) {
    throw new WorkspaceError('The parent folder does not exist');
  }
  const position = folder.position ?? endPosition(doc, folder.parentId, 'folders');
  doc.transact(() => {
    const node = new Y.Node();
    doc.get(WORKSPACE_FOLDERS).setAttr(folder.id, node);
    node.setAttr('name', folder.name);
    node.setAttr('parent', folder.parentId);
    node.setAttr('position', position);
    node.setAttr('sortMode', 'manual');
  }, origin);
}

export function renameFolder(doc: Y.Doc, id: string, name: string, origin: unknown = null): void {
  const node = requireFolder(doc, id);
  doc.transact(() => node.setAttr('name', name), origin);
}

/** The highest valid order key in `positions`, or null when none are valid. */
function lastValidKey(positions: readonly string[]): string | null {
  let last: string | null = null;
  for (const position of positions) {
    if (isOrderKey(position) && (last === null || position > last)) last = position;
  }
  return last;
}

/**
 * Merges `sourceId` into `targetId` in one transaction (PEN-311 item 10, PEN-409): every note and
 * subfolder moves to the end of `targetId` in manual order (respecting `together`), any subfolder
 * whose trimmed, case-folded name matches one in `targetId` merges recursively, and the emptied
 * `sourceId` is removed (not to Trash: nothing in it is lost). Returns false without mutating when
 * either folder is missing, `sourceId === targetId`, or `targetId` is inside `sourceId`.
 */
export function mergeFolder(
  doc: Y.Doc,
  sourceId: string,
  targetId: string,
  origin: unknown = null,
): boolean {
  if (sourceId === targetId) return false;
  const initial = readWorkspace(doc);
  if (!initial.folders.some((folder) => folder.id === sourceId)) return false;
  if (!initial.folders.some((folder) => folder.id === targetId)) return false;
  if (isWithin(initial.folders, targetId, sourceId)) return false;

  const norm = (name: string) => name.trim().toLocaleLowerCase();
  const merge = (src: string, dst: string): void => {
    const { folders, notes } = readWorkspace(doc);
    const dstTogether = child(doc, WORKSPACE_FOLDERS, dst)?.getAttr('together') === true;
    const dstFolders = folders.filter((folder) => folder.parentId === dst);
    const dstNotes = notes.filter((note) => note.folderId === dst);

    const srcNotes = notes.filter((note) => note.folderId === src).sort(compareOrder);
    let lastNotePos = lastValidKey(
      dstTogether
        ? [...dstFolders.map((folder) => folder.position), ...dstNotes.map((note) => note.position)]
        : dstNotes.map((note) => note.position),
    );
    for (const note of srcNotes) {
      const node = child(doc, WORKSPACE_NOTES, note.id);
      if (!node) continue;
      const position = keyBetween(lastNotePos, null);
      lastNotePos = position;
      node.setAttr('folder', dst);
      node.setAttr('position', position);
    }

    const srcFolders = folders.filter((folder) => folder.parentId === src).sort(compareOrder);
    let lastFolderPos = dstTogether
      ? lastNotePos
      : lastValidKey(dstFolders.map((folder) => folder.position));
    const dstByName = new Map<string, FolderRecord>();
    for (const folder of dstFolders) {
      const key = norm(folder.name);
      if (!dstByName.has(key)) dstByName.set(key, folder);
    }
    for (const sub of srcFolders) {
      // Two folders moved into each other on two devices: the target is inside its own source.
      if (sub.id === dst) continue;
      const key = norm(sub.name);
      const twin = dstByName.get(key);
      if (twin) {
        merge(sub.id, twin.id);
        continue;
      }
      const node = child(doc, WORKSPACE_FOLDERS, sub.id);
      if (!node) continue;
      const position = keyBetween(lastFolderPos, null);
      lastFolderPos = position;
      node.setAttr('parent', dst);
      node.setAttr('position', position);
      dstByName.set(key, sub);
    }

    doc.get(WORKSPACE_FOLDERS).deleteAttr(src);
  };

  doc.transact(() => merge(sourceId, targetId), origin);
  return true;
}

/** Moves a folder; refuses to put it inside itself (concurrent moves are resolved on read). */
export function moveFolder(
  doc: Y.Doc,
  id: string,
  parentId: string | null,
  position: string,
  origin: unknown = null,
): void {
  const node = requireFolder(doc, id);
  if (parentId !== null) requireFolder(doc, parentId);
  const folders = readFolders(doc);
  if (isWithin(folders, parentId, id)) {
    throw new WorkspaceError('A folder cannot move into itself or one of its subfolders');
  }
  doc.transact(() => {
    node.setAttr('parent', parentId);
    node.setAttr('position', position);
  }, origin);
}

/** Sort mode of a folder, or of the top level when `folderId` is null. Synced (T7). */
export function setSortMode(
  doc: Y.Doc,
  folderId: string | null,
  mode: SortMode,
  origin: unknown = null,
): void {
  const node = folderId === null ? doc.get(WORKSPACE_ROOT) : requireFolder(doc, folderId);
  doc.transact(() => node.setAttr('sortMode', mode), origin);
}

/** A folder's AI Descriptions value (PEN-161); Inherit removes it. Synced, merged on its own. */
export function setFolderAiDescription(
  doc: Y.Doc,
  folderId: string,
  value: 'inherit' | 'on' | 'off',
  origin: unknown = null,
): void {
  const node = requireFolder(doc, folderId);
  const now: unknown = node.getAttr(AI_DESCRIPTION_ATTR);
  if ((now ?? 'inherit') === value) return;
  doc.transact(() => {
    if (value === 'inherit') node.deleteAttr(AI_DESCRIPTION_ATTR);
    else node.setAttr(AI_DESCRIPTION_ATTR, value);
  }, origin);
}

/**
 * Sets or clears a folder's auto-incrementing key counter (`prefix`, monotonic `floor`, `inherit`).
 * Passing `prefix: null` removes the counter attributes from the folder.
 */
export function setFolderKeys(
  doc: Y.Doc,
  folderId: string,
  config: {
    readonly prefix: string | null;
    readonly floor?: number;
    readonly inherit?: boolean;
  },
  origin: unknown = null,
): void {
  const node = requireFolder(doc, folderId);
  if (config.prefix === null || config.prefix.trim() === '') {
    doc.transact(() => {
      node.deleteAttr(KEY_PREFIX_ATTR);
      node.deleteAttr(KEY_FLOOR_ATTR);
      node.deleteAttr(KEY_INHERIT_ATTR);
    }, origin);
    return;
  }
  const prefix = normaliseKeyPrefix(config.prefix);
  if (!prefix) throw new WorkspaceError(`Invalid key prefix: ${config.prefix}`);
  const currentFloorRaw: unknown = node.getAttr(KEY_FLOOR_ATTR);
  const currentFloor =
    typeof currentFloorRaw === 'number' &&
    Number.isSafeInteger(currentFloorRaw) &&
    currentFloorRaw >= 0
      ? currentFloorRaw
      : 0;
  const requestedFloor =
    config.floor !== undefined
      ? Math.max(0, Math.min(MAX_KEY_NUMBER, Math.floor(config.floor)))
      : currentFloor;
  const inherit = config.inherit !== false;
  doc.transact(() => {
    node.setAttr(KEY_PREFIX_ATTR, prefix);
    if (requestedFloor > 0) node.setAttr(KEY_FLOOR_ATTR, requestedFloor);
    else node.deleteAttr(KEY_FLOOR_ATTR);
    if (!inherit) node.setAttr(KEY_INHERIT_ATTR, false);
    else node.deleteAttr(KEY_INHERIT_ATTR);
  }, origin);
}

/** Monotonically raises a folder's key counter floor so allocated numbers are never reused. */
export function raiseFolderKeyFloor(
  doc: Y.Doc,
  folderId: string,
  floor: number,
  origin: unknown = null,
): void {
  const node = child(doc, WORKSPACE_FOLDERS, folderId);
  if (!node) return;
  const clamped = Math.max(0, Math.min(MAX_KEY_NUMBER, Math.floor(floor)));
  const current: unknown = node.getAttr(KEY_FLOOR_ATTR);
  const currentNum =
    typeof current === 'number' && Number.isSafeInteger(current) && current >= 0 ? current : 0;
  if (clamped <= currentNum) return;
  doc.transact(() => node.setAttr(KEY_FLOOR_ATTR, clamped), origin);
}

/** Raises every counter of the key's prefix to its number, so none gives it out again. */
export function raiseKeyFloors(doc: Y.Doc, key: string, origin: unknown = null): void {
  const parsed = parseNoteKey(key);
  if (!parsed) return;
  for (const folder of readFolders(doc)) {
    if (folder.keyPrefix === parsed.prefix) {
      raiseFolderKeyFloor(doc, folder.id, parsed.number, origin);
    }
  }
}

/**
 * The highest number any counter of `prefix` has given out: two folders may count one prefix, and
 * a key given out by either is taken, its note here or gone for good.
 */
export function keyFloor(folders: Iterable<FolderRecord>, prefix: string): number {
  let floor = 0;
  for (const folder of folders) {
    if (folder.keyPrefix === prefix) floor = Math.max(floor, folder.keyFloor ?? 0);
  }
  return floor;
}

/** What a folder brings to another notebook besides its name and what is in it (A1145). */
export type CarriedFolder = Pick<
  FolderRecord,
  'sortMode' | 'together' | 'aiDescription' | 'keyPrefix' | 'keyFloor' | 'keyInherit'
>;

/**
 * Gives a folder made for one of another notebook what that one had: its sort, its AI Descriptions
 * value and, when it `moved`, its key counter. A copy's counter stays with the original (A1893).
 */
export function carryFolder(
  doc: Y.Doc,
  id: string,
  from: CarriedFolder,
  options: { readonly moved: boolean },
  origin: unknown = null,
): void {
  doc.transact(() => {
    if (from.sortMode !== 'manual') setSortMode(doc, id, from.sortMode, origin);
    if (from.together) setTogether(doc, id, origin);
    if (from.aiDescription) setFolderAiDescription(doc, id, from.aiDescription, origin);
    if (options.moved && from.keyPrefix) {
      setFolderKeys(
        doc,
        id,
        {
          prefix: from.keyPrefix,
          floor: from.keyFloor ?? 0,
          inherit: from.keyInherit !== false,
        },
        origin,
      );
    }
  }, origin);
}

/**
 * Puts a folder's subfolders and notes (null: the top level's) in one Manual order (T62 item 6),
 * so a note may sit above or between them. Their order keys are then compared across both kinds;
 * the caller re-keys them in the same transaction. Never unset: an order once mixed stays mixed.
 */
export function setTogether(doc: Y.Doc, folderId: string | null, origin: unknown = null): void {
  const node = folderId === null ? doc.get(WORKSPACE_ROOT) : requireFolder(doc, folderId);
  doc.transact(() => node.setAttr('together', true), origin);
}

/**
 * Adds a note to the registry (idempotent: an existing entry is left alone).
 * Two devices registering the same note concurrently each create an entry
 * node; one wins whole, so the note keeps one consistent folder and position
 * (the other device's choice is lost, which is acceptable for a first filing).
 */
export function registerNote(
  doc: Y.Doc,
  note: { id: string; folderId: string | null; position?: string },
  origin: unknown = null,
): void {
  if (child(doc, WORKSPACE_NOTES, note.id)) return;
  const ends = note.position === undefined ? lastPositions(doc) : null;
  const position = note.position ?? keyBetween(ends!.last.get(note.folderId) ?? null, null);
  const before = ends?.updates;
  doc.transact(() => {
    const node = new Y.Node();
    doc.get(WORKSPACE_NOTES).setAttr(note.id, node);
    node.setAttr('folder', note.folderId);
    node.setAttr('position', position);
  }, origin);
  // This note's entry was the only change: the rest of what was read still stands.
  if (ends && ends.updates === before! + 1) {
    ends.last.set(note.folderId, position);
    ends.at = ends.updates;
  }
}

/**
 * The last position of a note in each folder, read once and kept while only `registerNote` changes
 * the WorkspaceDoc: an import or an agent makes thousands of notes in a row, and reading every
 * entry for each made that quadratic.
 */
interface LastPositions {
  readonly last: Map<string | null, string>;
  /** Updates to the doc so far, and how many `last` is as of. */
  updates: number;
  at: number;
}
const lastPositionsOf = new WeakMap<Y.Doc, LastPositions>();

function lastPositions(doc: Y.Doc): LastPositions {
  let kept = lastPositionsOf.get(doc);
  if (!kept) {
    const made: LastPositions = { last: new Map(), updates: 0, at: -1 };
    doc.on('update', () => void made.updates++);
    lastPositionsOf.set(doc, (kept = made));
  }
  if (kept.at === kept.updates) return kept;
  kept.last.clear();
  for (const [, value] of doc.get(WORKSPACE_NOTES).attrEntries()) {
    if (!(value instanceof Y.Node)) continue;
    const folderId = stringOrNull(value.getAttr('folder'));
    const position = stringOrNull(value.getAttr('position')) ?? 'a0';
    const last = kept.last.get(folderId);
    if ((last === undefined || position > last) && isOrderKey(position)) {
      kept.last.set(folderId, position);
    }
  }
  kept.at = kept.updates;
  return kept;
}

/**
 * Files a daily or weekly note under `Journal/<year>/<month>` or `Journal/<year>/Weekly` (T19),
 * creating the folders it needs with ids derived from their paths under the notebook's `salt`
 * (A820), so two devices doing this offline make the same folders. A folder of that name already
 * there (any case, one the person made or a clone brought) is used, as the Inbox is. A note already filed (by any
 * device) stays where it is.
 */
export function fileJournalNote(
  doc: Y.Doc,
  id: string,
  kind: PeriodKind,
  period: string,
  salt?: string,
): void {
  if (child(doc, WORKSPACE_NOTES, id)) return;
  const levels = journalLevels(kind, period);
  doc.transact(() => {
    let parentId: string | null = null;
    for (let depth = 1; depth <= levels.length; depth++) {
      const folderId = journalFolderId(levels.slice(0, depth).join('/'), salt);
      const name = levels[depth - 1]!;
      const folders = readFolders(doc);
      const own: { readonly id: string } | undefined =
        folders.find((folder) => folder.id === folderId) ??
        folders.find(
          (folder) =>
            folder.parentId === parentId && folder.name.trim().toLowerCase() === name.toLowerCase(),
        );
      if (!own) createFolder(doc, { id: folderId, name, parentId });
      parentId = own?.id ?? folderId;
    }
    registerNote(doc, { id, folderId: parentId });
  });
}

/** The top-level folder captures are filed in (T30). */
export const INBOX = 'Inbox';

/**
 * The Inbox captured notes are filed in (T30): the notebook's own top-level `Inbox` (any case)
 * if there is one, else one made with an id derived from its name under `salt`, so two devices
 * capturing offline make one Inbox. Returns its id.
 */
export function inboxFolder(doc: Y.Doc, salt?: string): string {
  const folders = readFolders(doc);
  const own = folders.find(
    (folder) =>
      folder.parentId === null && folder.name.trim().toLowerCase() === INBOX.toLowerCase(),
  );
  if (own) return own.id;
  const id = journalFolderId(INBOX, salt);
  if (!folders.some((folder) => folder.id === id)) {
    createFolder(doc, { id, name: INBOX, parentId: null });
  }
  return id;
}

export function moveNote(
  doc: Y.Doc,
  noteId: string,
  folderId: string | null,
  position: string,
  origin: unknown = null,
): void {
  const node = child(doc, WORKSPACE_NOTES, noteId);
  if (!node) throw new WorkspaceError('No such note');
  if (folderId !== null) requireFolder(doc, folderId);
  doc.transact(() => {
    node.setAttr('folder', folderId);
    node.setAttr('position', position);
  }, origin);
}

export function unregisterNote(doc: Y.Doc, noteId: string, origin: unknown = null): void {
  doc.transact(() => doc.get(WORKSPACE_NOTES).deleteAttr(noteId), origin);
}

function requireFolder(doc: Y.Doc, id: string): Y.Node {
  const node = child(doc, WORKSPACE_FOLDERS, id);
  if (!node) throw new WorkspaceError('No such folder');
  return node;
}

export * from './trash';
export * from './settings';
