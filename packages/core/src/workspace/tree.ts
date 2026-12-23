/**
 * The folder tree as every client reads it (T7). The WorkspaceDoc stores
 * each folder's parent as a plain field, so concurrent moves can form a
 * cycle (A moved into B while B moved into A). Reading never writes a
 * repair: a cycle is broken by a deterministic rule, so all clients show
 * the same tree. Folders whose parent is missing (deleted concurrently)
 * show at the top level, and so do notes whose folder is missing.
 */
import { compareOrder } from './order';
import { UNTITLED } from '../titles';

export type SortMode = 'manual' | 'alpha' | 'modified';
export const SORT_MODES: readonly SortMode[] = ['manual', 'alpha', 'modified'];

export interface FolderRecord {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly position: string;
  readonly sortMode: SortMode;
  /**
   * Its subfolders and notes share one Manual order (T62 item 6), so a note may sit above or
   * between them; absent (never false) until a note or folder is first placed among the other
   * kind, so every tree reads as before: subfolders, then notes.
   */
  readonly together?: true;
  /** Its AI Descriptions value (PEN-161): `on` or `off`; absent is Inherit. */
  readonly aiDescription?: 'on' | 'off';
  /** Auto-incrementing key prefix for notes in this folder (e.g. `PEN`). */
  readonly keyPrefix?: string;
  /** Monotonic counter floor: next allocated key is at least `keyFloor + 1`. */
  readonly keyFloor?: number;
  /** Whether subfolders inherit this folder's key counter (default true when absent). */
  readonly keyInherit?: boolean;
}

export interface NoteEntry {
  readonly id: string;
  readonly folderId: string | null;
  readonly position: string;
  readonly title: string;
  /** Sequential note key (e.g. `PEN-342`), shown ahead of title. */
  readonly key?: string;
  /** Epoch ms; for 'modified' sorting. */
  readonly updatedAt: number;
  /** A base (PEN-27), not a note: the tree draws it with its own icon and opens it as a base. */
  readonly base?: true;
  /** A plugin's item (PEN-296): its kind, `<plugin>/<kind>`, whose icon the tree draws. */
  readonly item?: string;
}

export interface FolderNode extends FolderRecord {
  /** The parent the tree actually uses (differs from parentId for orphans and broken cycles). */
  readonly effectiveParentId: string | null;
  readonly folders: FolderNode[];
  readonly notes: NoteEntry[];
}

export interface WorkspaceTree {
  readonly rootSortMode: SortMode;
  /** The top level's folders and notes share one Manual order (T62 item 6). */
  readonly rootTogether?: true;
  readonly folders: FolderNode[];
  readonly notes: NoteEntry[];
  readonly byId: ReadonlyMap<string, FolderNode>;
}

/**
 * Each folder's effective parent. Rule for a cycle: the folder with the
 * smallest id on it moves to the top level (its stored parent is kept, so
 * a later move can resolve the cycle for real).
 */
export function effectiveParents(folders: readonly FolderRecord[]): Map<string, string | null> {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const parent = new Map<string, string | null>();
  for (const folder of folders) {
    parent.set(
      folder.id,
      folder.parentId !== null && byId.has(folder.parentId) ? folder.parentId : null,
    );
  }
  // Walk up from every folder; any revisit inside one walk is a cycle.
  const settled = new Set<string>();
  for (const start of folders) {
    const path: string[] = [];
    const onPath = new Set<string>();
    let current: string | null = start.id;
    while (current !== null && !settled.has(current)) {
      if (onPath.has(current)) {
        const cycle = path.slice(path.indexOf(current));
        const breaker = cycle.reduce((min, id) => (id < min ? id : min));
        parent.set(breaker, null);
        break;
      }
      onPath.add(current);
      path.push(current);
      current = parent.get(current) ?? null;
    }
    for (const id of path) settled.add(id);
  }
  return parent;
}

/**
 * Folders and notes with the places the tree shows them in: a folder whose parent is missing or
 * that a cycle was broken at, and a note whose folder is missing, are at the top level.
 */
export function effectivePlaces<
  F extends FolderRecord,
  N extends { readonly folderId: string | null },
>(folders: readonly F[], notes: readonly N[]): { folders: F[]; notes: N[] } {
  const parents = effectiveParents(folders);
  return {
    folders: folders.map((folder) => {
      const parentId = parents.get(folder.id) ?? null;
      return parentId === folder.parentId ? folder : { ...folder, parentId };
    }),
    notes: notes.map((note) =>
      note.folderId === null || parents.has(note.folderId) ? note : { ...note, folderId: null },
    ),
  };
}

/** True when `candidateId` is `folderId` or lies below it: moving folderId there would loop. */
export function isWithin(
  folders: readonly FolderRecord[],
  candidateId: string | null,
  folderId: string,
): boolean {
  const parents = effectiveParents(folders);
  for (let current = candidateId; current !== null; current = parents.get(current) ?? null) {
    if (current === folderId) return true;
  }
  return false;
}

/**
 * A folder and every folder below it, as the tree shows them (cycles and
 * orphans resolved as `effectiveParents` does); empty for an unknown folder.
 * Search filters by folder with it (T22).
 */
export function folderSubtree(folders: readonly FolderRecord[], folderId: string): Set<string> {
  const parents = effectiveParents(folders);
  const out = new Set<string>();
  if (!parents.has(folderId)) return out;
  for (const folder of folders) {
    for (
      let current: string | null = folder.id;
      current !== null;
      current = parents.get(current) ?? null
    ) {
      if (current === folderId) {
        out.add(folder.id);
        break;
      }
    }
  }
  return out;
}

/**
 * A folder's names from the top, `Projects/Garden`, as the tree shows them
 * (cycles and orphans resolved as `effectiveParents` does); null for an
 * unknown folder. Folder-scoped tokens are shown by it (T37).
 */
export function folderPath(folders: readonly FolderRecord[], folderId: string): string | null {
  return folderPaths(folders)(folderId);
}

/**
 * `folderPath` for many folders or notes of one notebook: the folders are read once, and each path
 * worked out once. Asked for each of 50,000 notes on its own, it took most of a base's query.
 */
export function folderPaths(folders: readonly FolderRecord[]): (folderId: string) => string | null {
  const parents = effectiveParents(folders);
  const names = new Map(folders.map((folder) => [folder.id, folder.name]));
  const known = new Map<string, string | null>();
  return (folderId) => {
    let path = known.get(folderId);
    if (path === undefined) {
      const levels: string[] = [];
      for (
        let current: string | null = folderId;
        current !== null;
        current = parents.get(current) ?? null
      ) {
        levels.unshift(names.get(current) ?? '');
      }
      known.set(folderId, (path = parents.has(folderId) ? levels.join('/') : null));
    }
    return path;
  };
}

export function buildTree(
  folders: readonly FolderRecord[],
  notes: readonly NoteEntry[],
  rootSortMode: SortMode = 'manual',
  rootTogether = false,
  /**
   * The tree before this one, for speed only: each folder's notes start in the order they had, so
   * sorting them again compares neighbours, not everything. After one new note among 50,000,
   * comparing every title held the page for a third of a second.
   */
  previous?: WorkspaceTree | null,
): WorkspaceTree {
  const parents = effectiveParents(folders);
  const nodes = new Map<string, FolderNode>();
  for (const folder of folders) {
    nodes.set(folder.id, {
      ...folder,
      effectiveParentId: parents.get(folder.id) ?? null,
      folders: [],
      notes: [],
    });
  }
  const rootFolders: FolderNode[] = [];
  const rootNotes: NoteEntry[] = [];
  for (const node of nodes.values()) {
    const parent = node.effectiveParentId === null ? null : nodes.get(node.effectiveParentId);
    (parent ? parent.folders : rootFolders).push(node);
  }
  for (const note of notes) {
    const folder = note.folderId === null ? undefined : nodes.get(note.folderId);
    (folder ? folder.notes : rootNotes).push(note);
  }
  for (const node of nodes.values()) {
    node.folders.sort(compareFolders(node.sortMode));
    sortNotes(node.notes, node.sortMode, previous?.byId.get(node.id)?.notes);
  }
  rootFolders.sort(compareFolders(rootSortMode));
  sortNotes(rootNotes, rootSortMode, previous?.notes);
  return {
    rootSortMode,
    ...(rootTogether ? { rootTogether: true as const } : {}),
    folders: rootFolders,
    notes: rootNotes,
    byId: nodes,
  };
}

/** Sorts `notes` in place, from the order `before` has them in when it is given. */
function sortNotes(notes: NoteEntry[], mode: SortMode, before: readonly NoteEntry[] = []): void {
  const now = new Map(before.length > 0 ? notes.map((note) => [note.id, note]) : []);
  // A note listed twice would lose one of its entries: sorted from scratch.
  if (now.size === notes.length) {
    let at = 0;
    for (const { id } of before) {
      const note = now.get(id);
      if (!note) continue;
      notes[at++] = note;
      now.delete(id);
    }
    for (const note of now.values()) notes[at++] = note;
  }
  notes.sort(compareNotes(mode));
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * How folders and notes sort by name: case and accents aside, digit runs as numbers ("Week 2"
 * before "Week 10"). Android's `FolderTree.natural` sorts the same: `tree-sort-v1.json`.
 */
export const compareNames = (a: string, b: string): number => collator.compare(a, b);

/** Subfolders: manual order in manual mode, otherwise by name (folders have no modified time). */
export function compareFolders(
  mode: SortMode,
): (
  a: Pick<FolderRecord, 'id' | 'name' | 'position'>,
  b: Pick<FolderRecord, 'id' | 'name' | 'position'>,
) => number {
  if (mode === 'manual') return compareOrder;
  return (a, b) => compareNames(a.name, b.name) || (a.id < b.id ? -1 : 1);
}

/** Notes in a folder sorted by `mode`, as every client shows them. */
export function compareNotes(
  mode: SortMode,
): (
  a: Pick<NoteEntry, 'id' | 'title' | 'position' | 'updatedAt'>,
  b: Pick<NoteEntry, 'id' | 'title' | 'position' | 'updatedAt'>,
) => number {
  switch (mode) {
    case 'manual':
      return compareOrder;
    case 'alpha':
      return (a, b) =>
        compareNames(a.title || UNTITLED, b.title || UNTITLED) || (a.id < b.id ? -1 : 1);
    case 'modified':
      return (a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1);
  }
}
