import { CommandButton } from '../shell/CommandButton';
import { NewItemMenuItems } from '../plugins/NewItemMenuItems';
import { newItemRequest } from '../plugins/new-item-request';
import { SORT_MODES } from '@penmoss/core/workspace';
import { Icon } from '@penmoss/ui/icons';
import { useRef, useState } from 'react';
import { useCommands } from '../commands/hooks';
import { useNotes } from '../notes/hooks';
import { useStartNewBase } from '../bases/start-new-base';
import { useSource } from '../sources/hooks';
import { navigate, notePath } from '../router';
import { ContextMenu } from '../shell/ContextMenu';
import { MenuItem } from '../shell/Menu';
import { useWorkspace } from './hooks';
import { SORT_LABELS, sortModeOf } from './model';
import { NewMenuItems } from './NewMenuItems';
import { useFolderTree } from './tree';

/** A notebook's Trash: where it is, its test id, and whether it is the page showing. */
export interface TreeTrash {
  readonly href: string;
  readonly testId: string;
  readonly current: boolean;
}

/**
 * A notebook's actions, on its name's row (T53 item 4): + (New in This Notebook: Note, Base,
 * dynamic plugin kinds and Folder at its top level), New Folder, and ⋯ (More Notebook Actions).
 * They show while the pointer is over the row or focus is in it, over the end of the name if it
 * needs the room; the sync dot stays at the far right. ⋯ holds Rename… (where the row can rename
 * its notebook), Sort Order… (its own menu) and Trash, whatever the sidebar's width, so the name
 * keeps room to be read (Ryan's review of #193, R2-20 and R2-21; replaces A1392's fold below
 * 16.5rem). It is the sidebar's right-click menu (`ContextMenu`), an icon beside each item. Sort
 * and New Folder act on the folder chosen in the tree, as they did on the bar below (T52).
 * Rendered in the notebook's source scope.
 */
export function TreeActions({
  currentFolder,
  onCurrentFolderChange,
  trash,
  onRename,
  onNewFolder,
}: {
  readonly currentFolder: string | null;
  readonly onCurrentFolderChange: (folderId: string | null) => void;
  readonly trash?: TreeTrash | undefined;
  /** Renames the notebook in place on its row (A1383); absent where the row cannot. */
  readonly onRename?: (() => void) | undefined;
  /** Creates a top-level folder in this notebook, expanding it first when collapsed. */
  readonly onNewFolder?: (() => void) | undefined;
}) {
  const commands = useCommands();
  const notes = useNotes();
  const workspace = useWorkspace();
  const source = useSource();
  const newBases = useStartNewBase();
  const { tree } = useFolderTree(true);
  const current = currentFolder !== null && tree.byId.has(currentFolder) ? currentFolder : null;
  const currentName = current === null ? 'the Top Level' : (tree.byId.get(current)?.name ?? '');
  const sortMode = sortModeOf(tree, current);
  const [newMenu, setNewMenu] = useState<{ x: number; y: number } | null>(null);
  const [sortMenu, setSortMenu] = useState<{ x: number; y: number } | null>(null);
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const underNew = () => {
    const rect = newButton.current?.getBoundingClientRect();
    return rect ? { x: rect.left, y: rect.bottom + 4 } : null;
  };
  /** Where a menu opens: under ⋯, which both open from. */
  const underMore = () => {
    const rect = moreButton.current?.getBoundingClientRect();
    return rect ? { x: rect.left, y: rect.bottom + 4 } : null;
  };
  const closeNewMenu = () => {
    setNewMenu(null);
    newButton.current?.focus();
  };
  /** Closes either ⋯ menu, focus back on ⋯. */
  const closeMenus = () => {
    setMoreMenu(null);
    setSortMenu(null);
    moreButton.current?.focus();
  };
  /** An item of ⋯: the menu closes, then it runs. */
  const choose = (run: () => void) => {
    setMoreMenu(null);
    run();
  };
  /** An item of +: the menu closes, then it runs. */
  const chooseNew = (run: () => void) => {
    setNewMenu(null);
    run();
  };
  /** A new note at the notebook's top level, opened; new notes go there next. */
  const newNote = () => {
    onCurrentFolderChange(null);
    const id = notes.create(new Date());
    workspace.registerNote(id, null);
    navigate(notePath(id));
  };
  const startNewFolder = () => {
    if (onNewFolder) {
      onNewFolder();
      return;
    }
    onCurrentFolderChange(null);
    commands.run('folder.new');
  };
  const moreOpen = moreMenu !== null || sortMenu !== null;
  const open = newMenu !== null || moreOpen;

  return (
    <div
      className="tree-actions row-end"
      data-testid="tree-actions"
      data-open={open ? '' : undefined}
    >
      <button
        ref={newButton}
        type="button"
        className="icon-btn"
        aria-haspopup="menu"
        aria-expanded={newMenu !== null}
        data-ui="menu"
        data-event="tree.new"
        aria-label="New in This Notebook"
        data-tip="New in This Notebook"
        data-testid="notebook-new"
        onClick={() => {
          setMoreMenu(null);
          setSortMenu(null);
          setNewMenu((shown) => (shown ? null : underNew()));
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' || newMenu !== null) return;
          event.preventDefault();
          setMoreMenu(null);
          setSortMenu(null);
          setNewMenu(underNew());
        }}
      >
        <Icon name="plus" />
      </button>
      <CommandButton command="folder.new" label="New Folder" icon="folderPlus" />
      <button
        ref={moreButton}
        type="button"
        className="icon-btn tree-actions-more"
        aria-haspopup="menu"
        aria-expanded={moreOpen}
        aria-label="More Notebook Actions"
        data-tip="More Notebook Actions"
        data-ui="menu"
        data-event="tree.more"
        data-testid="notebook-more"
        onClick={() => {
          setNewMenu(null);
          if (moreOpen) {
            setMoreMenu(null);
            setSortMenu(null);
          } else setMoreMenu(underMore());
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' || moreOpen) return;
          event.preventDefault();
          setNewMenu(null);
          setMoreMenu(underMore());
        }}
      >
        <Icon name="more" />
      </button>
      {newMenu ? (
        <ContextMenu
          label="New in This Notebook"
          x={newMenu.x}
          y={newMenu.y}
          anchor={newButton}
          onClose={closeNewMenu}
        >
          <NewMenuItems
            scope="notebook"
            testId="notebook-new"
            guidedNewBase={newBases.guided}
            onNewNote={() => chooseNew(newNote)}
            onNewBase={() =>
              chooseNew(() => {
                onCurrentFolderChange(null);
                newBases.start(source, notes, workspace, null);
              })
            }
            onNewItem={(pluginId, kind) =>
              chooseNew(() => {
                onCurrentFolderChange(null);
                newItemRequest.set({ source, folderId: null, pluginId, kind });
              })
            }
            onNewFolder={() => chooseNew(startNewFolder)}
            folderId={null}
          />
        </ContextMenu>
      ) : null}
      {moreMenu ? (
        <ContextMenu
          label="More Notebook Actions"
          x={moreMenu.x}
          y={moreMenu.y}
          anchor={moreButton}
          onClose={closeMenus}
        >
          {onRename ? (
            <MenuItem
              icon="pencil"
              data-testid="notebook-more-rename"
              data-event="tree.more.rename"
              onClick={() => choose(onRename)}
            >
              Rename…
            </MenuItem>
          ) : null}
          <MenuItem
            icon="base"
            data-testid="notebook-more-new-base"
            data-command="base.new"
            onClick={() =>
              choose(() => {
                onCurrentFolderChange(null);
                newBases.start(source, notes, workspace, null);
              })
            }
          >
            {newBases.guided ? 'New Base…' : 'New Base'}
          </MenuItem>
          <NewItemMenuItems
            testId="notebook-more-new"
            onNew={(pluginId, kind) =>
              choose(() => {
                onCurrentFolderChange(null);
                newItemRequest.set({ source, folderId: null, pluginId, kind });
              })
            }
          />
          <MenuItem
            icon="sort"
            aria-haspopup="menu"
            data-testid="sort-order"
            data-event="tree.more.sort-order"
            data-sort={sortMode}
            onClick={() => choose(() => setSortMenu(underMore()))}
          >
            Sort Order…
          </MenuItem>
          {trash ? <div className="menu-sep" role="separator" /> : null}
          {trash ? (
            <MenuItem
              icon="trash"
              data-command={trash.href === '/trash' ? 'app.trash' : undefined}
              data-testid={trash.testId}
              data-event="tree.more.trash"
              aria-current={trash.current ? 'page' : undefined}
              onClick={() => choose(() => navigate(trash.href))}
            >
              Trash
            </MenuItem>
          ) : null}
        </ContextMenu>
      ) : null}
      {sortMenu ? (
        <ContextMenu
          label={`Sort Order for ${currentName}`}
          x={sortMenu.x}
          y={sortMenu.y}
          anchor={moreButton}
          onClose={closeMenus}
        >
          {SORT_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              role="menuitemradio"
              aria-checked={mode === sortMode}
              tabIndex={-1}
              className="menu-item"
              data-ui="item"
              data-event="tree.sort-order.choose"
              onClick={() => {
                workspace.setSortMode(current, mode);
                closeMenus();
              }}
            >
              <span className="menu-check" aria-hidden="true">
                {mode === sortMode ? <Icon name="check" /> : null}
              </span>
              <span className="menu-label">{SORT_LABELS[mode]}</span>
            </button>
          ))}
        </ContextMenu>
      ) : null}
    </div>
  );
}
