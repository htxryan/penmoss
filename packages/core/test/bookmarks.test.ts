import { describe, expect, it } from 'vitest';
import {
  addedBookmark,
  BOOKMARKS_SETTING,
  bookmarkedNotes,
  bookmarkSettings,
  bookmarksOf,
  bookmarksProblem,
  findBookmark,
  locateBookmark,
  MAX_BOOKMARKS,
  movedBookmark,
  newBookmarkId,
  QUICK_ACCESS_SETTING,
  removedBookmark,
  renamedBookmark,
  type Bookmark,
} from '../src/settings/quick-access';

type Group = Extract<Bookmark, { kind: 'group' }>;
type Grouped = Group['items'][number];

const note = (id: string): Grouped => ({ kind: 'note', id });
const folder: Grouped = { kind: 'folder', id: 'folder-1', folderId: 'f1' };
const heading: Grouped = { kind: 'heading', id: 'heading-1', noteId: 'n2', heading: 'Plan' };
const search: Grouped = {
  kind: 'search',
  id: 'search-1',
  name: 'Open tasks',
  query: 'task-todo:',
  filters: { tag: 'work', matchCase: true },
};
const group: Group = { kind: 'group', id: 'group-1', name: 'Work', items: [heading, search] };

describe('Quick Access bookmarks (PEN-370)', () => {
  it('stores notes, folders, headings, searches and one level of groups', () => {
    expect(bookmarksProblem([note('n1'), folder, group])).toBeNull();
    expect(bookmarksProblem(null)).toBeNull();
    expect(bookmarksProblem('x')).not.toBeNull();
    expect(bookmarksProblem([{ kind: 'shelf', id: 'a' }])).not.toBeNull();
    expect(bookmarksProblem([{ kind: 'group', id: 'g', name: 'G', items: [group] }])).toMatch(
      /group inside a group/,
    );
    expect(bookmarksProblem([{ ...search, query: '' }])).not.toBeNull();
    expect(bookmarksProblem([{ ...search, filters: { tag: 3 } }])).not.toBeNull();
    expect(bookmarksProblem([note('n1'), note('n1')])).toMatch(/repeats/);
    const many = Array.from({ length: MAX_BOOKMARKS }, (_, i) => note(`n${i}`));
    expect(bookmarksProblem(many)).toBeNull();
    // A group counts, and so does each bookmark in it.
    expect(bookmarksProblem([...many.slice(2), group])).not.toBeNull();
  });

  it('keeps the pinned notes in step with what an older build pinned', () => {
    // Unset: the pinned notes alone.
    expect(bookmarksOf({ [QUICK_ACCESS_SETTING]: ['n1', 'n2'] })).toEqual([note('n1'), note('n2')]);
    // A note unpinned elsewhere goes, one pinned elsewhere comes at the end.
    const settings = {
      [QUICK_ACCESS_SETTING]: ['n3', 'n2'],
      [BOOKMARKS_SETTING]: [note('n1'), { ...group, items: [note('n2'), heading] }, folder],
    };
    expect(bookmarksOf(settings)).toEqual([
      { ...group, items: [note('n2'), heading] },
      folder,
      note('n3'),
    ]);
    // Unreadable bookmarks fall back to the notes.
    expect(bookmarksOf({ [QUICK_ACCESS_SETTING]: ['n1'], [BOOKMARKS_SETTING]: 'x' })).toEqual([
      note('n1'),
    ]);
    const list = [note('n1'), { ...group, items: [note('n2')] }];
    expect(bookmarkedNotes(list)).toEqual(['n1', 'n2']);
    expect(bookmarkSettings(list)).toEqual({
      [BOOKMARKS_SETTING]: list,
      [QUICK_ACCESS_SETTING]: ['n1', 'n2'],
    });
  });

  it('adds a place once, into a group when asked, and refuses when full', () => {
    const list = [note('n1'), group];
    expect(addedBookmark(list, folder)).toEqual([note('n1'), group, folder]);
    expect(addedBookmark(list, folder, 'group-1')).toEqual([
      note('n1'),
      { ...group, items: [heading, search, folder] },
    ]);
    // The same heading, written differently, is already there.
    const same = { ...heading, id: 'heading-2', heading: ' plan ' };
    expect(findBookmark(list, same)).toBe(heading);
    expect(addedBookmark(list, same)).toBe(list);
    const full = Array.from({ length: MAX_BOOKMARKS }, (_, i) => note(`n${i}`));
    expect(addedBookmark(full, folder)).toBeNull();
  });

  it('removes a group keeping its bookmarks in its place, unless asked to take them', () => {
    const list = [note('n1'), group, folder];
    expect(removedBookmark(list, 'group-1')).toEqual([note('n1'), heading, search, folder]);
    expect(removedBookmark(list, 'group-1', { withItems: true })).toEqual([note('n1'), folder]);
    expect(removedBookmark(list, 'search-1')).toEqual([
      note('n1'),
      { ...group, items: [heading] },
      folder,
    ]);
  });

  it('moves bookmarks into, out of and within groups, never a group into a group', () => {
    const list = [note('n1'), group, folder];
    expect(locateBookmark(list, 'search-1')).toEqual({ item: search, group: 'group-1', index: 1 });
    expect(movedBookmark(list, 'n1', 'group-1', 0)).toEqual([
      { ...group, items: [note('n1'), heading, search] },
      folder,
    ]);
    expect(movedBookmark(list, 'heading-1', null, 0)).toEqual([
      heading,
      note('n1'),
      { ...group, items: [search] },
      folder,
    ]);
    expect(movedBookmark(list, 'folder-1', null, 0)).toEqual([folder, note('n1'), group]);
    expect(movedBookmark(list, 'group-1', 'group-1', 0)).toBe(list);
    expect(movedBookmark(list, 'n1', 'nowhere', 0)).toBe(list);
  });

  it('renames groups and saved searches, ignoring an empty name', () => {
    const list = [group];
    const renamed = renamedBookmark(list, 'search-1', '  Todo  ');
    expect(locateBookmark(renamed, 'search-1')?.item).toMatchObject({ name: 'Todo' });
    expect(renamedBookmark(list, 'group-1', 'Home')[0]).toMatchObject({ name: 'Home' });
    expect(renamedBookmark(list, 'group-1', '   ')).toBe(list);
  });

  it('makes ids the setting accepts', () => {
    const id = newBookmarkId('search');
    expect(bookmarksProblem([{ ...search, id }])).toBeNull();
  });
});
