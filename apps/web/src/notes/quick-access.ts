import {
  addedBookmark,
  bookmarkedNotes,
  bookmarkSettings,
  bookmarksOf,
  locateBookmark,
  movedBookmark,
  removedBookmark,
  renamedBookmark,
  type Bookmark,
} from '@penmoss/core/quick-access';
import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import { useAppSettings, useSourcesState } from '../sources/hooks';
import { displayTitle, type NoteListEntry } from './list';
import { notePath } from '../router';

export interface QuickAccess {
  /** The pinned note ids, in pin order (trashed or unknown ones included: they stay pinned). */
  readonly ids: readonly string[];
  /** Pins `id` at the end, or unpins it; false when the list is full and nothing changed. */
  readonly toggle: (id: string) => boolean;
  readonly pinned: (id: string) => boolean;
  /** Moves a pinned note to `index` in the list (T53 item 10: dragged into order). */
  readonly move: (id: string, index: number) => void;
  /** Settings can change now: this device's copy is read (until then they are only defaults). */
  readonly canChange: boolean;
}

/** Writes `list` as Quick Access's bookmarks and its pinned notes beside them (PEN-370). */
function writeBookmarks(
  workspace: { setSetting(key: string, value: unknown): void },
  list: readonly Bookmark[],
) {
  for (const [key, value] of Object.entries(bookmarkSettings(list)))
    workspace.setSetting(key, value);
}

/**
 * Quick Access (T51, A946): the notes pinned to reach from anywhere, one synced setting
 * (`quickAccess.notes`), now among bookmarks of folders, headings, searches and groups
 * (`quickAccess.bookmarks`, PEN-370). Read from and written to the app's own settings (the
 * Journal notebook's, A827, as the palette's are), whichever source's note is open, so a pin made
 * beside a git note lands in the same list.
 */
export function useQuickAccess(): QuickAccess {
  const sources = useSourcesState();
  const { workspace, settings, loaded } = useAppSettings();
  const ids = bookmarkedNotes(bookmarksOf(settings));
  /** Whether any source this window holds knows the note (its Trash too); null while unsure. */
  const knows = useCallback(
    (id: string): boolean | null => {
      let unsure = false;
      for (const { notes: each } of sources.all) {
        const known = each.knows(id);
        if (known === true) return true;
        if (known === null) unsure = true;
      }
      return unsure ? null : false;
    },
    [sources],
  );
  const toggle = useCallback(
    (id: string) => {
      // The list now, not this render's: two quick toggles must not undo each other.
      const next = pinToggled(bookmarksOf(workspace.settings()), id, knows);
      if (next === null) return false;
      // An empty list is stored, not removed: an older pin elsewhere must not come back.
      writeBookmarks(workspace, next);
      return true;
    },
    [workspace, knows],
  );
  const move = useCallback(
    (id: string, index: number) => {
      const list = bookmarksOf(workspace.settings());
      const found = locateBookmark(list, id);
      if (!found) return;
      // Among the pinned notes, as before bookmarks: the place of the note now at `index`.
      const notes = bookmarkedNotes(list).filter((each) => each !== id);
      const before = notes[index];
      const at = before ? locateBookmark(list, before) : null;
      const next = at
        ? movedBookmark(
            list,
            id,
            at.group,
            at.index - (at.group === found.group && found.index < at.index ? 1 : 0),
          )
        : movedBookmark(list, id, found.group, Number.MAX_SAFE_INTEGER);
      writeBookmarks(workspace, next);
    },
    [workspace],
  );
  const pinned = (id: string) => ids.includes(id);
  return { ids, toggle, pinned, move, canChange: loaded };
}

export interface Bookmarks {
  /** Quick Access's bookmarks, groups and their items, in order. */
  readonly list: readonly Bookmark[];
  /** Adds a bookmark (into a group when given); false when Quick Access is full. */
  readonly add: (item: Bookmark, into?: string | null) => boolean;
  /** Removes a bookmark; a group's bookmarks stay unless `withItems`. */
  readonly remove: (id: string, withItems?: boolean) => void;
  /** Moves a bookmark to `index` of a group (null: the top level). */
  readonly move: (id: string, group: string | null, index: number) => void;
  /**
   * Moves a bookmark to before or after `target`, or last into the group `target` with `into`.
   * It reads the list as it is now, so a note pinned a moment ago (not yet in `list`) moves too.
   */
  readonly moveNear: (id: string, target: string, after: boolean, into?: boolean) => void;
  /** Renames a group or a saved search. */
  readonly rename: (id: string, name: string) => void;
  readonly canChange: boolean;
}

/** Quick Access's bookmarks of every kind (PEN-370), read and changed. */
export function useBookmarks(): Bookmarks {
  const { workspace, settings, loaded } = useAppSettings();
  const list = bookmarksOf(settings);
  const current = useCallback(() => bookmarksOf(workspace.settings()), [workspace]);
  const add = useCallback(
    (item: Bookmark, into: string | null = null) => {
      const next = addedBookmark(current(), item, into);
      if (next === null) return false;
      writeBookmarks(workspace, next);
      return true;
    },
    [workspace, current],
  );
  const remove = useCallback(
    (id: string, withItems = false) =>
      writeBookmarks(workspace, removedBookmark(current(), id, { withItems })),
    [workspace, current],
  );
  const move = useCallback(
    (id: string, group: string | null, index: number) =>
      writeBookmarks(workspace, movedBookmark(current(), id, group, index)),
    [workspace, current],
  );
  const moveNear = useCallback(
    (id: string, target: string, after: boolean, into = false) => {
      if (id === target) return;
      const now = current();
      const at = locateBookmark(now, target);
      const from = locateBookmark(now, id);
      if (!at || !from) return;
      if (into) {
        const group = now.find((each) => each.id === target);
        if (group?.kind === 'group') {
          writeBookmarks(workspace, movedBookmark(now, id, target, group.items.length));
        }
        return;
      }
      // Counted among the others there: one before it in the same list moves it up one.
      const shift = from.group === at.group && from.index < at.index ? 1 : 0;
      writeBookmarks(
        workspace,
        movedBookmark(now, id, at.group, at.index - shift + (after ? 1 : 0)),
      );
    },
    [workspace, current],
  );
  const rename = useCallback(
    (id: string, name: string) => writeBookmarks(workspace, renamedBookmark(current(), id, name)),
    [workspace, current],
  );
  return { list, add, remove, move, moveNear, rename, canChange: loaded };
}

/**
 * The list with the note `id` pinned (at the end) or unpinned (T51, A946); null when it is full.
 * A full list first lets go of pins no source knows any more (not in any note list, nor in Trash:
 * deleted for good, or a removed git notebook's), which the sidebar and menus never show and so
 * could never be unpinned (T51 review). Only when pinning: unpinning never drops another pin, and
 * a pin whose note cannot be told yet (`knows` null, a list still loading) stays.
 */
export function pinToggled(
  list: readonly Bookmark[],
  id: string,
  knows: (id: string) => boolean | null,
): readonly Bookmark[] | null {
  if (locateBookmark(list, id)?.item.kind === 'note') return removedBookmark(list, id);
  const note: Bookmark = { kind: 'note', id };
  const next = addedBookmark(list, note);
  if (next !== null) return next;
  let reachable = list;
  for (const pin of bookmarkedNotes(list)) {
    if (knows(pin) === false) reachable = removedBookmark(reachable, pin);
  }
  if (reachable === list) return null;
  return addedBookmark(reachable, note);
}

export interface QuickAccessNote {
  readonly id: string;
  /** As the note list has it: empty for an untitled note (show `displayTitle`). */
  readonly title: string;
  /**
   * The notebook it is in, by name (T53 item 10): a git notebook's, a notebook folder's, or the
   * default notebook's. Null unless asked for.
   */
  readonly notebook: string | null;
}

/**
 * The pinned notes with their titles, in pin order (T51, A946), looked up in every source this
 * window holds. A trashed note, or one not on this device, is left out but stays pinned. With
 * `withNotebooks`, each names its notebook too (T53 item 10).
 */
export function useQuickAccessNotes(withNotebooks = false): readonly QuickAccessNote[] {
  const { ids } = useQuickAccess();
  const state = useSourcesState();
  const lists = useMemo(() => state.all.map((source) => source.notes), [state]);
  /** The notebook's name for a note in the list at `index`. */
  const notebookOf = useCallback((index: number): string => state.all[index]?.name ?? '', [state]);
  const subscribe = useMemo(
    () => (listener: () => void) => {
      const offs = lists.map((source) => source.subscribe(listener));
      return () => {
        for (const off of offs) off();
      };
    },
    [lists],
  );
  // Each source's list keeps its reference until it changes: the same snapshot until one does.
  const last = useRef<readonly (readonly NoteListEntry[])[]>([]);
  const read = useCallback(() => {
    const now = lists.map((source) => source.list());
    const same =
      now.length === last.current.length && now.every((list, i) => list === last.current[i]);
    if (!same) last.current = now;
    return last.current;
  }, [lists]);
  const snapshot = useSyncExternalStore(subscribe, read, read);
  const key = ids.join(',');
  return useMemo(() => {
    const found = new Map<string, { title: string; index: number }>();
    snapshot.forEach((list, index) => {
      for (const entry of list) found.set(entry.id, { title: entry.title, index });
    });
    return key
      .split(',')
      .filter((id) => id !== '' && found.has(id))
      .map((id) => {
        const { title, index } = found.get(id)!;
        return { id, title, notebook: withNotebooks ? notebookOf(index) : null };
      });
  }, [snapshot, key, notebookOf, withNotebooks]);
}

/** One bookmark as Quick Access shows it (PEN-370), its place looked up in every notebook. */
export interface BookmarkRow {
  readonly bookmark: Bookmark;
  /** What the row says: a note's title, a heading, a folder's or a search's name. */
  readonly label: string;
  /** Said quietly after it: the note a heading is in, a saved query, a notebook's name. */
  readonly detail: string | null;
  /** The app path a note or heading opens; null for a folder, a search or a group. */
  readonly path: string | null;
  /** A note's kind (its icon), when the bookmark is a note. */
  readonly noteKind?: NoteListEntry['kind'];
  /** A group's bookmarks that can be shown. */
  readonly items?: readonly BookmarkRow[];
}

/**
 * Quick Access's rows (PEN-370): each bookmark whose note or folder this window knows (a trashed
 * note's or a gone folder's bookmark stays, unshown, as a pinned note does, A946), and every
 * group. With `withNotebooks`, a note or folder names its notebook.
 */
export function useBookmarkRows(withNotebooks = false): readonly BookmarkRow[] {
  const { list } = useBookmarks();
  const state = useSourcesState();
  const lists = useMemo(() => state.all.map((source) => source.notes), [state]);
  const subscribe = useMemo(
    () => (listener: () => void) => {
      const offs = state.all.flatMap((source) => [
        source.notes.subscribe(listener),
        source.workspace.subscribe(listener),
      ]);
      return () => {
        for (const off of offs) off();
      };
    },
    [state],
  );
  const last = useRef<{
    lists: readonly (readonly NoteListEntry[])[];
    folders: readonly unknown[];
  }>({
    lists: [],
    folders: [],
  });
  const read = useCallback(() => {
    const now = lists.map((source) => source.list());
    const folders = state.all.map((source) => source.workspace.getState().snapshot.folders);
    const same =
      now.length === last.current.lists.length &&
      now.every((each, i) => each === last.current.lists[i]) &&
      folders.every((each, i) => each === last.current.folders[i]);
    if (!same) last.current = { lists: now, folders };
    return last.current;
  }, [lists, state]);
  const snapshot = useSyncExternalStore(subscribe, read, read);
  return useMemo(() => {
    const notes = new Map<string, { entry: NoteListEntry; notebook: string }>();
    snapshot.lists.forEach((each, index) => {
      for (const entry of each)
        notes.set(entry.id, { entry, notebook: state.all[index]?.name ?? '' });
    });
    const folders = new Map<string, { name: string; notebook: string }>();
    state.all.forEach((source, index) => {
      const records = (snapshot.folders[index] ?? []) as readonly { id: string; name: string }[];
      for (const folder of records)
        folders.set(folder.id, { name: folder.name, notebook: source.name });
    });
    const rowOf = (bookmark: Bookmark): BookmarkRow | null => {
      switch (bookmark.kind) {
        case 'note': {
          const found = notes.get(bookmark.id);
          if (!found) return null;
          return {
            bookmark,
            label: displayTitle(found.entry.title),
            detail: withNotebooks ? found.notebook : null,
            path: notePath(bookmark.id),
            ...(found.entry.kind ? { noteKind: found.entry.kind } : {}),
          };
        }
        case 'heading': {
          const found = notes.get(bookmark.noteId);
          if (!found) return null;
          return {
            bookmark,
            label: bookmark.heading,
            detail: displayTitle(found.entry.title),
            path: `${notePath(bookmark.noteId)}?heading=${encodeURIComponent(bookmark.heading)}`,
          };
        }
        case 'folder': {
          const found = folders.get(bookmark.folderId);
          if (!found) return null;
          return {
            bookmark,
            label: found.name,
            detail: withNotebooks ? found.notebook : null,
            path: null,
          };
        }
        case 'search':
          return {
            bookmark,
            label: bookmark.name,
            detail: bookmark.name === bookmark.query ? null : bookmark.query,
            path: null,
          };
        case 'group':
          return {
            bookmark,
            label: bookmark.name,
            detail: null,
            path: null,
            items: bookmark.items.flatMap((item) => rowOf(item) ?? []),
          };
      }
    };
    return list.flatMap((bookmark) => rowOf(bookmark) ?? []);
  }, [list, snapshot, state, withNotebooks]);
}
