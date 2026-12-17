import {
  MAX_BOOKMARKS,
  locateBookmark,
  newBookmarkId,
  type Bookmark,
} from '@penmoss/core/quick-access';
import { Icon, type IconName } from '@penmoss/ui/icons';
import {
  useId,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { REVEAL, hasTabs, linkAuxHandler, linkHandler, openPath } from '../router';
import { useStoredCollapse, useStoredSet } from '../shell/collapsed';
import { ContextMenu } from '../shell/ContextMenu';
import { OpenNoteItems } from '../shell/OpenNoteItems';
import { MenuItem } from '../shell/Menu';
import { useSidebarLayout } from '../shell/sidebar-layout-state';
import { openNoteWindow } from '../window/open';
import { draggedNoteIds, NOTE_DRAG_TYPE, NOTES_DRAG_TYPE } from './note-drag';
import { useBookmarkRows, useBookmarks, useQuickAccess, type BookmarkRow } from './quick-access';
import { SectionHead } from '../shell/SectionHead';
import { addressOf } from '../address';
import { revealFolder } from '../workspace/reveal-folder';
import { showSavedSearch } from '../search/show-tag';

/** Whether Quick Access is collapsed on this device (T51, A946). */
export const QUICK_ACCESS_COLLAPSED_KEY = 'penmoss.sidebar.quickAccess';
/** Which of Quick Access's groups are closed on this device (PEN-370). */
const CLOSED_GROUPS_KEY = 'penmoss.sidebar.quickAccess.closedGroups';

const DRAG_TYPE = 'application/x-penmoss-pin';

/** Each bookmark kind's icon (PEN-370). */
const KIND_ICON: Readonly<Record<Bookmark['kind'], IconName>> = {
  note: 'file',
  heading: 'heading',
  folder: 'folder',
  search: 'search',
  group: 'folder',
};

/** Each bookmark kind's tracked open (PEN-137): the note's id is the one Quick Access had. */
const KIND_EVENT: Readonly<Record<Bookmark['kind'], string>> = {
  note: 'sidebar.quick-access.note',
  heading: 'sidebar.quick-access.heading',
  folder: 'sidebar.quick-access.folder',
  search: 'sidebar.quick-access.search',
  group: 'sidebar.quick-access.group.toggle',
};

/** A row's place, for a drop or a move: the group it is in (null: the top level) and its index. */
interface Place {
  readonly group: string | null;
  readonly index: number;
}

/**
 * Quick Access at the top of the sidebar (T51, A946): the pinned notes, and since PEN-370
 * folders, headings, saved searches and groups of them, in order, from any source. A note opens,
 * a heading opens its note there, a folder is revealed in the tree, a search runs. A trashed
 * note, or a folder gone, drops out without being unpinned. Collapsed or open on this device,
 * with the sections' chevron; each group too.
 *
 * T53 item 10: a bookmark's right-click menu (or the context-menu key) has Remove from Quick
 * Access; one dragged onto another goes before or after it, by the half it lands in (Alt+↑ and
 * Alt+↓ move the focused one), and into a group when dropped on its name. Settings → Sidebar may
 * name each note's notebook under its title. Shown with no notes too, and a note dragged in from
 * Notebooks or Recent Notes is pinned (A989): before or after the bookmark it lands on, or last.
 */
export function QuickAccessSection({
  activeId,
  tools,
}: {
  readonly activeId: string | null;
  /** The section's drag handle and ✕ (T53 item 8). */
  readonly tools?: ReactNode;
}) {
  const { quickAccessNotebook } = useSidebarLayout();
  const rows = useBookmarkRows(quickAccessNotebook);
  const quickAccess = useQuickAccess();
  const bookmarks = useBookmarks();
  const [collapsed, toggle] = useStoredCollapse(QUICK_ACCESS_COLLAPSED_KEY);
  const [closedGroups, toggleGroup] = useStoredSet(CLOSED_GROUPS_KEY);
  const [menu, setMenu] = useState<{ x: number; y: number; row: BookmarkRow } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [hint, setHint] = useState<{ id: string; after: boolean; into?: boolean } | null>(null);
  /** A note from elsewhere is over the section. */
  const [receiving, setReceiving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const canChange = bookmarks.canChange;

  /** Every shown row with its place, top level and groups' rows in order. */
  const placeOf = (bookmarkId: string): Place | null => {
    const found = locateBookmark(bookmarks.list, bookmarkId);
    return found ? { group: found.group, index: found.index } : null;
  };
  /** Moves `pin` to before or after `target` (or into the group `target`, last). */
  const moveNear = (pin: string, target: string, after: boolean, into = false) => {
    if (pin === target) return;
    const at = placeOf(target);
    const from = placeOf(pin);
    if (!at || !from) return;
    if (into) {
      const group = bookmarks.list.find((each) => each.id === target);
      if (group?.kind === 'group') bookmarks.move(pin, target, group.items.length);
      return;
    }
    // Counted among the others there: one before it in the same list moves it up one.
    const shift = from.group === at.group && from.index < at.index ? 1 : 0;
    bookmarks.move(pin, at.group, at.index - shift + (after ? 1 : 0));
  };
  const place = (event: DragEvent<HTMLElement>, target: BookmarkRow) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const offset = event.clientY - rect.top;
    if (target.bookmark.kind === 'group' && dragging !== target.bookmark.id) {
      const quarter = rect.height / 4;
      if (offset > quarter && offset < rect.height - quarter) {
        return { id: target.bookmark.id, after: true, into: true };
      }
    }
    return { id: target.bookmark.id, after: offset > rect.height / 2 };
  };
  /** A bookmark being moved, or one or more notes from Notebooks or Recent Notes to pin. */
  const accepts = (event: DragEvent<HTMLElement>) =>
    canChange &&
    (dragging !== null ||
      event.dataTransfer.types.includes(NOTE_DRAG_TYPE) ||
      event.dataTransfer.types.includes(NOTES_DRAG_TYPE));
  /** Pins the dropped note(s) in order, before or after `target` (or last); already-pinned ones move there. */
  const pinDropped = (
    event: DragEvent<HTMLElement>,
    target: { id: string; after: boolean; into?: boolean } | null,
  ) => {
    const noteIds = draggedNoteIds(event.dataTransfer);
    if (noteIds.length === 0) return;
    let full = false;
    const pinnedNow: string[] = [];
    for (const note of noteIds) {
      if (quickAccess.pinned(note) || quickAccess.toggle(note)) pinnedNow.push(note);
      else full = true;
    }
    setNotice(
      full
        ? `Quick Access is full: it holds ${MAX_BOOKMARKS} bookmarks. Remove one to pin ${noteIds.length > 1 ? 'all of these notes' : 'this note'}.`
        : null,
    );
    if (pinnedNow.length === 0 || !target) return;
    const ordered = target.after && !target.into ? [...pinnedNow].reverse() : pinnedNow;
    for (const note of ordered) moveNear(note, target.id, target.after, target.into);
  };
  const endDrop = () => {
    setHint(null);
    setDragging(null);
    setReceiving(false);
  };
  const focusPin = (pin: string) =>
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`[data-bookmark-id="${pin}"]`)?.focus(),
    );
  const closeMenu = () => {
    const pin = menu?.row.bookmark.id;
    setMenu(null);
    if (pin) focusPin(pin);
  };
  /** A new group named New Group, holding `with` when given, renamed at once. */
  const newGroup = (withBookmark: string | null) => {
    const group: Bookmark = {
      kind: 'group',
      id: newBookmarkId('group'),
      name: 'New Group',
      items: [],
    };
    if (!bookmarks.add(group)) {
      setNotice(`Quick Access is full: it holds ${MAX_BOOKMARKS} bookmarks.`);
      return;
    }
    if (withBookmark) bookmarks.move(withBookmark, group.id, 0);
    if (closedGroups.has(group.id)) toggleGroup(group.id);
    setRenaming(group.id);
  };

  /** Opens a bookmark: its note, its note at the heading, its folder in the tree, its search. */
  const open = (row: BookmarkRow, event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) => {
    const bookmark = row.bookmark;
    if (bookmark.kind === 'folder') {
      event.preventDefault();
      revealFolder(bookmark.folderId);
    } else if (bookmark.kind === 'search') {
      event.preventDefault();
      showSavedSearch(bookmark);
    } else if (bookmark.kind === 'group') {
      event.preventDefault();
      toggleGroup(bookmark.id);
    }
  };

  const rowKeys =
    (row: BookmarkRow, siblings: readonly BookmarkRow[], index: number) =>
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        setMenu({ x: rect.left + 16, y: rect.bottom, row });
        return;
      }
      if (!event.altKey || !canChange) return;
      const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
      const target = siblings[index + by];
      if (by === 0 || !target) return;
      event.preventDefault();
      moveNear(row.bookmark.id, target.bookmark.id, by > 0);
      focusPin(row.bookmark.id);
    };

  const renderRow = (row: BookmarkRow, siblings: readonly BookmarkRow[], index: number) => {
    const bookmark = row.bookmark;
    const isGroup = bookmark.kind === 'group';
    const closed = isGroup && closedGroups.has(bookmark.id);
    const noteId =
      bookmark.kind === 'note' ? bookmark.id : bookmark.kind === 'heading' ? bookmark.noteId : null;
    const label =
      renaming === bookmark.id ? (
        <input
          className="sb-quick-rename"
          aria-label={isGroup ? 'Group Name' : 'Search Name'}
          data-testid="quick-access-rename"
          defaultValue={row.label}
          autoFocus
          onClick={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Enter') {
              bookmarks.rename(bookmark.id, event.currentTarget.value);
              setRenaming(null);
              focusPin(bookmark.id);
            } else if (event.key === 'Escape') {
              setRenaming(null);
              focusPin(bookmark.id);
            }
          }}
          onBlur={(event) => {
            bookmarks.rename(bookmark.id, event.currentTarget.value);
            setRenaming(null);
          }}
        />
      ) : (
        <span className="label">
          <span className="sb-item-title" data-user-text="">
            {row.label}
          </span>
          {row.detail !== null ? (
            <span
              className="sb-item-notebook"
              data-testid={
                bookmark.kind === 'note' ? 'quick-access-notebook-name' : 'quick-access-detail'
              }
              data-user-text=""
            >
              {row.detail}
            </span>
          ) : null}
        </span>
      );
    const common = {
      className: isGroup ? 'sb-item sb-quick-group' : 'sb-item',
      'data-bookmark-id': bookmark.id,
      'data-kind': bookmark.kind,
      draggable: canChange && renaming !== bookmark.id,
      'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
      onContextMenu: (event: MouseEvent<HTMLElement>) => {
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY, row });
      },
      onKeyDown: rowKeys(row, siblings, index),
      onDragStart: (event: DragEvent<HTMLElement>) => {
        event.dataTransfer.setData(DRAG_TYPE, bookmark.id);
        event.dataTransfer.effectAllowed = 'move';
        setDragging(bookmark.id);
      },
      onDragEnd: endDrop,
    };
    const icon = (
      <Icon name={isGroup ? (closed ? 'chevR' : 'chevD') : KIND_ICON[bookmark.kind]} size={16} />
    );
    const item =
      row.path !== null ? (
        <a
          {...common}
          data-ui="item"
          data-event={KIND_EVENT[bookmark.kind]}
          href={addressOf(row.path)}
          aria-current={noteId === activeId && bookmark.kind === 'note' ? 'page' : undefined}
          data-testid={bookmark.kind === 'note' ? 'quick-access-note' : 'quick-access-bookmark'}
          data-note-id={noteId ?? undefined}
          onClick={linkHandler(row.path, REVEAL)}
          onAuxClick={linkAuxHandler(row.path, REVEAL)}
        >
          {icon}
          {label}
        </a>
      ) : (
        <button
          {...common}
          type="button"
          data-ui="item"
          data-event={KIND_EVENT[bookmark.kind]}
          data-testid={isGroup ? 'quick-access-group' : 'quick-access-bookmark'}
          aria-expanded={isGroup ? !closed : undefined}
          onClick={(event) => open(row, event)}
        >
          {icon}
          {label}
          {isGroup ? (
            <span className="sb-quick-count" aria-hidden="true">
              {row.items?.length ?? 0}
            </span>
          ) : null}
        </button>
      );
    return (
      <li
        key={bookmark.id}
        data-dragging={dragging === bookmark.id ? '' : undefined}
        data-drop={
          hint?.id === bookmark.id && dragging !== bookmark.id
            ? hint.into
              ? 'inside'
              : hint.after
                ? 'after'
                : 'before'
            : undefined
        }
        onDragOver={(event) => {
          if (!accepts(event)) return;
          // A group goes into no group: dropped on a grouped bookmark, it lands beside its group.
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = dragging ? 'move' : 'copy';
          if (!dragging && !receiving) setReceiving(true);
          const next = place(event, row);
          if (hint?.id !== next.id || hint.after !== next.after || hint.into !== next.into)
            setHint(next);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHint(null);
        }}
        onDrop={(event) => {
          if (!accepts(event)) return;
          event.preventDefault();
          event.stopPropagation();
          const at = place(event, row);
          if (dragging) moveNear(dragging, bookmark.id, at.after, at.into === true);
          else pinDropped(event, at);
          endDrop();
        }}
      >
        {item}
        {isGroup && !closed && row.items && row.items.length > 0 ? (
          <ul className="sb-quick-list sb-quick-group-items" role="list">
            {row.items.map((child, childIndex) => renderRow(child, row.items!, childIndex))}
          </ul>
        ) : null}
      </li>
    );
  };

  const menuRow = menu?.row ?? null;
  const menuBookmark = menuRow?.bookmark ?? null;
  const groups = bookmarks.list.filter(
    (each): each is Extract<Bookmark, { kind: 'group' }> => each.kind === 'group',
  );
  const inGroup = menuBookmark ? (placeOf(menuBookmark.id)?.group ?? null) : null;

  return (
    <section
      className="sb-section sb-quick"
      aria-labelledby={`${id}-name`}
      data-testid="quick-access"
      data-collapsed={collapsed ? 'true' : undefined}
      data-receiving={receiving ? 'true' : undefined}
      onDragOver={(event) => {
        if (dragging || !accepts(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        if (!receiving) setReceiving(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setReceiving(false);
          setHint(null);
        }
      }}
      onDrop={(event) => {
        if (dragging || !accepts(event)) return;
        event.preventDefault();
        pinDropped(event, null);
        endDrop();
      }}
    >
      <SectionHead
        name="Quick Access"
        data-event="sidebar.quick-access.toggle"
        nameId={`${id}-name`}
        collapsed={collapsed}
        onToggle={toggle}
        controls={`${id}-body`}
        tools={tools}
        hint={
          // On the title's row, so an empty Quick Access costs the sidebar no more than its title.
          rows.length === 0 ? (
            <span className="sb-section-hint" data-testid="quick-access-empty">
              Drag Here to Pin
            </span>
          ) : undefined
        }
      />
      {collapsed ? null : rows.length === 0 ? (
        // Open and empty: quiet words in the panel, not a bare gap (feedback of 6 Nov).
        <p id={`${id}-body`} className="sb-quick-empty" data-testid="quick-access-none">
          No notes
        </p>
      ) : (
        <ul ref={list} id={`${id}-body`} className="sb-quick-list" role="list">
          {rows.map((row, index) => renderRow(row, rows, index))}
        </ul>
      )}
      {notice ? (
        <p className="list-empty" role="status" data-testid="quick-access-notice">
          {notice}
        </p>
      ) : null}
      {menu && menuRow && menuBookmark ? (
        <ContextMenu
          label={`Quick Access: “${menuRow.label}”`}
          x={menu.x}
          y={menu.y}
          onClose={closeMenu}
        >
          {/* The open group leads, as on the tree's notes (Ryan, A1571). */}
          {menuBookmark.kind === 'note' || menuBookmark.kind === 'heading' ? (
            <OpenNoteItems
              testIdPrefix="quick-access"
              onTab={
                hasTabs() && menuRow.path
                  ? () => {
                      const path = menuRow.path!;
                      setMenu(null);
                      openPath(path, 'background', REVEAL);
                    }
                  : null
              }
              onWindow={() => {
                const noteId = menuBookmark.kind === 'note' ? menuBookmark.id : menuBookmark.noteId;
                setMenu(null);
                openNoteWindow(
                  noteId,
                  menuBookmark.kind === 'heading' ? menuBookmark.heading : null,
                );
              }}
            />
          ) : null}
          {menuBookmark.kind === 'group' || menuBookmark.kind === 'search' ? (
            <MenuItem
              icon="pencil"
              data-testid="quick-access-rename-item"
              data-event="sidebar.quick-access.rename"
              disabled={!canChange}
              onClick={() => {
                setMenu(null);
                setRenaming(menuBookmark.id);
              }}
            >
              Rename…
            </MenuItem>
          ) : null}
          {menuBookmark.kind !== 'group' ? (
            <>
              {groups
                .filter((group) => group.id !== inGroup)
                .map((group) => (
                  <MenuItem
                    key={group.id}
                    icon="folder"
                    data-testid="quick-access-move-to-group"
                    data-event="sidebar.quick-access.move-to-group"
                    disabled={!canChange}
                    onClick={() => {
                      setMenu(null);
                      bookmarks.move(menuBookmark.id, group.id, group.items.length);
                    }}
                  >
                    Move to “{group.name}”
                  </MenuItem>
                ))}
              {inGroup !== null ? (
                <MenuItem
                  icon="outdent"
                  data-testid="quick-access-move-out"
                  data-event="sidebar.quick-access.move-out"
                  disabled={!canChange}
                  onClick={() => {
                    setMenu(null);
                    const at = bookmarks.list.findIndex((each) => each.id === inGroup);
                    bookmarks.move(menuBookmark.id, null, at + 1);
                  }}
                >
                  Move Out of Group
                </MenuItem>
              ) : null}
              <MenuItem
                icon="folderPlus"
                data-testid="quick-access-new-group"
                data-event="sidebar.quick-access.new-group"
                disabled={!canChange}
                onClick={() => {
                  setMenu(null);
                  newGroup(menuBookmark.id);
                }}
              >
                Move to New Group
              </MenuItem>
              <div className="menu-sep" role="separator" />
            </>
          ) : null}
          <MenuItem
            icon="pin"
            data-testid="quick-access-remove"
            data-event={
              menuBookmark.kind === 'group'
                ? 'sidebar.quick-access.remove-group'
                : 'sidebar.quick-access.remove'
            }
            disabled={!canChange}
            onClick={() => {
              setMenu(null);
              bookmarks.remove(menuBookmark.id);
            }}
          >
            {menuBookmark.kind === 'group' ? 'Remove Group' : 'Remove from Quick Access'}
          </MenuItem>
        </ContextMenu>
      ) : null}
    </section>
  );
}
