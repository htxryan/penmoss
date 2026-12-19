/**
 * Quick Access (T51 item 18, A946): notes a person pins to reach from anywhere, the Mac's menu
 * bar icon, the sidebar and Android's Home. One synced per-user setting, `quickAccess.notes`:
 * note ids in pin order, at most a hundred (PEN-370), beside the bookmarks below. The web writes it in its WorkspaceDoc; the Android app
 * through `PUT /api/settings`, which checks it with these same rules.
 */

export const QUICK_ACCESS_SETTING = 'quickAccess.notes';

/** At most this many pinned notes (PEN-370: was 20; bookmarks of every kind share this cap). */
export const MAX_QUICK_ACCESS = 100;

/** A note id as the apps make them (ULIDs, 26 characters) or as older notes have them. */
const NOTE_ID = /^[0-9A-Za-z_-]{1,80}$/;

/** Why `value` cannot be stored as `quickAccess.notes`, or null when it can. */
export function quickAccessProblem(value: unknown): string | null {
  if (value === null) return null;
  if (!Array.isArray(value)) return `${QUICK_ACCESS_SETTING} must be a list of note ids`;
  if (value.length > MAX_QUICK_ACCESS)
    return `${QUICK_ACCESS_SETTING} must have at most ${MAX_QUICK_ACCESS} notes`;
  const seen = new Set<string>();
  for (const id of value as unknown[]) {
    if (typeof id !== 'string' || !NOTE_ID.test(id))
      return `${QUICK_ACCESS_SETTING} must hold note ids`;
    if (seen.has(id)) return `${QUICK_ACCESS_SETTING} repeats ${id}`;
    seen.add(id);
  }
  return null;
}

/** The pinned ids, or none while unset or unreadable. */
export function quickAccessOf(settings: Readonly<Record<string, unknown>>): readonly string[] {
  const value = settings[QUICK_ACCESS_SETTING];
  return value !== undefined && value !== null && quickAccessProblem(value) === null
    ? (value as string[])
    : [];
}

/** The list with `id` pinned (at the end) or unpinned; null when it is full. */
export function toggledQuickAccess(list: readonly string[], id: string): readonly string[] | null {
  if (list.includes(id)) return list.filter((entry) => entry !== id);
  if (list.length >= MAX_QUICK_ACCESS) return null;
  return [...list, id];
}

/**
 * The list with `id` moved to `index` (T53 item 10: Quick Access is dragged into order); the
 * list as it was when `id` is not pinned.
 */
export function movedQuickAccess(
  list: readonly string[],
  id: string,
  index: number,
): readonly string[] {
  if (!list.includes(id)) return list;
  const rest = list.filter((entry) => entry !== id);
  const at = Math.max(0, Math.min(index, rest.length));
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/*
 * Bookmarks (PEN-370): Quick Access holds folders, headings, saved searches and groups too, in
 * one synced setting, `quickAccess.bookmarks`. The pinned notes stay in `quickAccess.notes` as
 * well, in the bookmarks' order, so the Mac's menu bar, the extension and older builds see them:
 * that list says which notes are pinned (an older build may have unpinned one), and the
 * bookmarks say where each sits and what else is there (`bookmarksOf`).
 */

export const BOOKMARKS_SETTING = 'quickAccess.bookmarks';

/** At most this many bookmarks, groups and the bookmarks in them all counted. */
export const MAX_BOOKMARKS = 100;

/** How long a group's or a saved search's name, and a saved query, may be. */
export const MAX_BOOKMARK_NAME = 200;

/** What a saved search keeps besides its words (Search's filters, A1127). */
export interface SavedSearchFilters {
  readonly notebookId?: string;
  readonly folderId?: string;
  readonly tag?: string;
  readonly matchCase?: boolean;
}

/** A bookmark that can sit in a group (every kind but a group). */
type GroupedBookmark =
  /** A note, a base or a plugin item: `id` is its note id. */
  | { readonly kind: 'note'; readonly id: string }
  | { readonly kind: 'folder'; readonly id: string; readonly folderId: string }
  | {
      readonly kind: 'heading';
      readonly id: string;
      readonly noteId: string;
      readonly heading: string;
    }
  | {
      readonly kind: 'search';
      readonly id: string;
      readonly name: string;
      readonly query: string;
      readonly filters?: SavedSearchFilters;
    };

/** A group of bookmarks, one level deep. */
interface BookmarkGroup {
  readonly kind: 'group';
  readonly id: string;
  readonly name: string;
  readonly items: readonly GroupedBookmark[];
}

export type Bookmark = GroupedBookmark | BookmarkGroup;

const BOOKMARK_ID = /^[0-9A-Za-z_:-]{1,120}$/;

const isText = (value: unknown, max = MAX_BOOKMARK_NAME): value is string =>
  typeof value === 'string' && value.length <= max;

function itemProblem(value: unknown, inGroup: boolean): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return `${BOOKMARKS_SETTING} must hold bookmarks`;
  }
  const item = value as Record<string, unknown>;
  if (typeof item['id'] !== 'string' || !BOOKMARK_ID.test(item['id'])) {
    return `${BOOKMARKS_SETTING} holds a bookmark without an id`;
  }
  switch (item['kind']) {
    case 'note':
      return NOTE_ID.test(item['id']) ? null : `${BOOKMARKS_SETTING} holds a note without its id`;
    case 'folder':
      return typeof item['folderId'] === 'string' && NOTE_ID.test(item['folderId'])
        ? null
        : `${BOOKMARKS_SETTING} holds a folder without its id`;
    case 'heading':
      return typeof item['noteId'] === 'string' &&
        NOTE_ID.test(item['noteId']) &&
        isText(item['heading']) &&
        item['heading'] !== ''
        ? null
        : `${BOOKMARKS_SETTING} holds a heading without its note or text`;
    case 'search': {
      if (!isText(item['name']) || !isText(item['query'], 1000) || item['query'] === '') {
        return `${BOOKMARKS_SETTING} holds a search without its name or query`;
      }
      const filters = item['filters'];
      if (filters === undefined) return null;
      if (typeof filters !== 'object' || filters === null || Array.isArray(filters)) {
        return `${BOOKMARKS_SETTING} holds a search with unreadable filters`;
      }
      for (const [name, each] of Object.entries(filters)) {
        const ok =
          name === 'matchCase'
            ? typeof each === 'boolean'
            : ['notebookId', 'folderId', 'tag'].includes(name) && isText(each);
        if (!ok) return `${BOOKMARKS_SETTING} holds a search with unreadable filters`;
      }
      return null;
    }
    case 'group': {
      if (inGroup) return `${BOOKMARKS_SETTING} holds a group inside a group`;
      if (!isText(item['name']) || item['name'] === '') {
        return `${BOOKMARKS_SETTING} holds a group without a name`;
      }
      if (!Array.isArray(item['items'])) return `${BOOKMARKS_SETTING} holds a group without items`;
      for (const child of item['items'] as unknown[]) {
        const problem = itemProblem(child, true);
        if (problem) return problem;
      }
      return null;
    }
    default:
      return `${BOOKMARKS_SETTING} holds a bookmark of no known kind`;
  }
}

/** Every bookmark, groups' too, in order (a group before its items). */
export function flatBookmarks(list: readonly Bookmark[]): Bookmark[] {
  return list.flatMap((item) => (item.kind === 'group' ? [item, ...item.items] : [item]));
}

/** Why `value` cannot be stored as `quickAccess.bookmarks`, or null when it can. */
export function bookmarksProblem(value: unknown): string | null {
  if (value === null) return null;
  if (!Array.isArray(value)) return `${BOOKMARKS_SETTING} must be a list of bookmarks`;
  for (const item of value as unknown[]) {
    const problem = itemProblem(item, false);
    if (problem) return problem;
  }
  const all = flatBookmarks(value as Bookmark[]);
  if (all.length > MAX_BOOKMARKS) {
    return `${BOOKMARKS_SETTING} must have at most ${MAX_BOOKMARKS} bookmarks`;
  }
  const seen = new Set<string>();
  for (const item of all) {
    if (seen.has(item.id)) return `${BOOKMARKS_SETTING} repeats ${item.id}`;
    seen.add(item.id);
  }
  return null;
}

/**
 * The bookmarks as Quick Access shows them: the stored ones, without a note `quickAccess.notes`
 * no longer pins, then the pinned notes they lack (pinned by an older build) at the end. Unset,
 * the pinned notes alone.
 */
export function bookmarksOf(settings: Readonly<Record<string, unknown>>): readonly Bookmark[] {
  const notes = quickAccessOf(settings);
  const value = settings[BOOKMARKS_SETTING];
  const stored =
    value !== undefined && value !== null && bookmarksProblem(value) === null
      ? (value as Bookmark[])
      : null;
  if (stored === null) return notes.map((id) => ({ kind: 'note', id }));
  const pinned = new Set(notes);
  const keep = (item: Bookmark) => item.kind !== 'note' || pinned.has(item.id);
  const kept: Bookmark[] = stored.flatMap((item): Bookmark[] =>
    item.kind === 'group'
      ? [{ ...item, items: item.items.filter(keep) }]
      : keep(item)
        ? [item]
        : [],
  );
  const placed = new Set(flatBookmarks(kept).map((item) => item.id));
  for (const id of notes) if (!placed.has(id)) kept.push({ kind: 'note', id });
  return kept;
}

/** The pinned notes, in the bookmarks' order: what `quickAccess.notes` holds beside them. */
export function bookmarkedNotes(list: readonly Bookmark[]): string[] {
  return flatBookmarks(list).flatMap((item) => (item.kind === 'note' ? [item.id] : []));
}

/** The settings to write for `list`: the bookmarks and the pinned notes beside them. */
export function bookmarkSettings(list: readonly Bookmark[]): Record<string, unknown> {
  return { [BOOKMARKS_SETTING]: list, [QUICK_ACCESS_SETTING]: bookmarkedNotes(list) };
}

/** What makes two bookmarks the same place: a note, a folder, a heading or a search. */
function bookmarkTarget(item: Bookmark): string {
  switch (item.kind) {
    case 'note':
      return `note:${item.id}`;
    case 'folder':
      return `folder:${item.folderId}`;
    case 'heading':
      return `heading:${item.noteId}#${item.heading.trim().toLowerCase()}`;
    case 'search':
      return `search:${JSON.stringify([item.query.trim(), item.filters ?? {}])}`;
    case 'group':
      return `group:${item.id}`;
  }
}

/** The bookmark already pinning the same place as `item`, if any. */
export function findBookmark(list: readonly Bookmark[], item: Bookmark): Bookmark | null {
  const target = bookmarkTarget(item);
  return flatBookmarks(list).find((each) => bookmarkTarget(each) === target) ?? null;
}

/** A fresh id for a bookmark that is not a note (time and chance, as short as is safe). */
export function newBookmarkId(kind: Exclude<Bookmark['kind'], 'note'>): string {
  const random = Math.floor(Math.random() * 36 ** 6)
    .toString(36)
    .padStart(6, '0');
  return `${kind}-${Date.now().toString(36)}${random}`;
}

/**
 * The list with `item` added at the end (or of the group `into`); the list as it was when the
 * same place is already there; null when the list is full.
 */
export function addedBookmark(
  list: readonly Bookmark[],
  item: Bookmark,
  into: string | null = null,
): readonly Bookmark[] | null {
  if (findBookmark(list, item)) return list;
  if (flatBookmarks(list).length + 1 > MAX_BOOKMARKS) return null;
  if (into !== null && item.kind !== 'group') {
    return list.map((each) =>
      each.kind === 'group' && each.id === into ? { ...each, items: [...each.items, item] } : each,
    );
  }
  return [...list, item];
}

/** The list without the bookmark `id`; a group goes with its bookmarks only when `withItems`. */
export function removedBookmark(
  list: readonly Bookmark[],
  id: string,
  { withItems = false }: { withItems?: boolean } = {},
): readonly Bookmark[] {
  const out: Bookmark[] = [];
  for (const item of list) {
    if (item.id === id) {
      // A group let go of: its bookmarks stay, where it was.
      if (item.kind === 'group' && !withItems) out.push(...item.items);
      continue;
    }
    out.push(
      item.kind === 'group'
        ? { ...item, items: item.items.filter((each) => each.id !== id) }
        : item,
    );
  }
  return out;
}

/** The bookmark `id`, if any, and the group it is in (null: the top level). */
export function locateBookmark(
  list: readonly Bookmark[],
  id: string,
): { readonly item: Bookmark; readonly group: string | null; readonly index: number } | null {
  for (const [index, item] of list.entries()) {
    if (item.id === id) return { item, group: null, index };
    if (item.kind === 'group') {
      const inner = item.items.findIndex((each) => each.id === id);
      if (inner !== -1) return { item: item.items[inner]!, group: item.id, index: inner };
    }
  }
  return null;
}

/**
 * The list with the bookmark `id` moved to `index` of the group `group` (null: the top level),
 * counted among the others there; the list as it was when it cannot go there (a group into a
 * group, an unknown group or bookmark).
 */
export function movedBookmark(
  list: readonly Bookmark[],
  id: string,
  group: string | null,
  index: number,
): readonly Bookmark[] {
  const found = locateBookmark(list, id);
  if (!found) return list;
  if (group !== null && found.item.kind === 'group') return list;
  if (group !== null && !list.some((each) => each.kind === 'group' && each.id === group)) {
    return list;
  }
  const without = removedBookmark(list, id, { withItems: true });
  const place = <T>(items: readonly T[], item: T): T[] => {
    const at = Math.max(0, Math.min(index, items.length));
    return [...items.slice(0, at), item, ...items.slice(at)];
  };
  if (group === null) return place(without, found.item);
  return without.map((each) =>
    each.kind === 'group' && each.id === group
      ? { ...each, items: place(each.items, found.item as GroupedBookmark) }
      : each,
  );
}

/** The list with the group or saved search `id` renamed. */
export function renamedBookmark(
  list: readonly Bookmark[],
  id: string,
  name: string,
): readonly Bookmark[] {
  const clean = name.trim().slice(0, MAX_BOOKMARK_NAME);
  if (!clean) return list;
  const renameItem = (item: GroupedBookmark): GroupedBookmark =>
    item.id === id && item.kind === 'search' ? { ...item, name: clean } : item;
  return list.map((item) =>
    item.kind === 'group'
      ? item.id === id
        ? { ...item, name: clean }
        : { ...item, items: item.items.map(renameItem) }
      : renameItem(item),
  );
}
