import type { Bookmark } from '@penmoss/core/quick-access';
import type { IconName } from '@penmoss/ui/icons';
import { Fragment } from 'react';
import { REVEAL, hasTabs, openIntent, openPath } from '../router';
import { showSavedSearch } from '../search/show-tag';
import { Menu, MenuItem } from '../shell/Menu';
import { useSidebarLayout } from '../shell/sidebar-layout-state';
import { revealFolder } from '../workspace/reveal-folder';
import { useBookmarkRows, type BookmarkRow } from './quick-access';

const KIND_ICON: Readonly<Record<Exclude<Bookmark['kind'], 'group'>, IconName>> = {
  note: 'file',
  heading: 'heading',
  folder: 'folder',
  search: 'search',
};

/**
 * Quick Access on the collapsed sidebar (Quanta feedback, PEN-182): a pin in the rail, under the
 * shortcuts, that opens the bookmarks as a menu beside the rail, in order, each group's under
 * its name (PEN-370). Choosing one opens it, as its row in the open sidebar does (⌘-click: a new
 * tab behind this one). The menu is the app's own (`Menu`), so its keys, Escape and focus are
 * every menu's.
 */
export function QuickAccessFlyout() {
  const { quickAccessNotebook } = useSidebarLayout();
  const rows = useBookmarkRows(quickAccessNotebook);
  const item = (row: BookmarkRow) => {
    const bookmark = row.bookmark;
    if (bookmark.kind === 'group') return null;
    return (
      <MenuItem
        key={bookmark.id}
        icon={KIND_ICON[bookmark.kind]}
        data-event={
          bookmark.kind === 'note'
            ? 'sidebar.quick-access.note'
            : `sidebar.quick-access.${bookmark.kind}`
        }
        data-testid="quick-access-flyout-note"
        data-note-id={bookmark.kind === 'note' ? bookmark.id : undefined}
        hint={row.detail !== null ? <span className="menu-keys">{row.detail}</span> : undefined}
        onClick={(event) => {
          if (bookmark.kind === 'folder') return revealFolder(bookmark.folderId);
          if (bookmark.kind === 'search') return showSavedSearch(bookmark);
          const intent = hasTabs() ? openIntent(event) : null;
          openPath(
            row.path!,
            intent === 'background' || intent === 'foreground' ? intent : 'current',
            REVEAL,
          );
        }}
      >
        {row.label}
      </MenuItem>
    );
  };
  return (
    <Menu
      label="Quick Access"
      icon="pin"
      iconSize={18}
      className="icon-btn sb-shortcut sb-quick-flyout"
      testId="quick-access-flyout"
      data-event="sidebar.quick-access.flyout"
    >
      {rows.length === 0 ? (
        <MenuItem
          icon="pin"
          disabled
          data-event="sidebar.quick-access.flyout-empty"
          data-testid="quick-access-flyout-empty"
        >
          No Pinned Notes
        </MenuItem>
      ) : (
        rows.map((row) =>
          row.bookmark.kind === 'group' ? (
            <Fragment key={row.bookmark.id}>
              <p className="menu-caption" aria-hidden="true" data-user-text="">
                {row.label}
              </p>
              {(row.items ?? []).map(item)}
            </Fragment>
          ) : (
            item(row)
          ),
        )
      )}
    </Menu>
  );
}
