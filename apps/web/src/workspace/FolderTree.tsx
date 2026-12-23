import { Icon } from '@penmoss/ui/icons';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { isApplePlatform } from '@penmoss/editor/keys';
import { findKeyConflicts } from '@penmoss/core/keys';
import { displayTitle } from '@penmoss/core/titles';
import { counted } from '@penmoss/core/words';
import { useKeys } from '../commands';
import { useCopyAgentReference, useNoteList, useNotes } from '../notes';
import { useFeatureOn } from '../plugins';
import { REVEAL, hasTabs, navigate, notePath, openPath } from '../router';
import { revealNotebooks, useOnRevealNote } from '../shell';
import { useSource, useSourcesState } from '../sources';
import { openNoteWindow } from '../window';
import { useExpanded } from './expanded';
import { useWorkspace, useWorkspaceState } from './hooks';
import { ancestors, revealFolders, rowKey, visibleRows, type Row } from './model';
import { revealedFolder, subscribeRevealFolder, tookFolder } from './reveal-folder';
import { isToggleClick, toggled, treeNoteClick } from './selection';
import { folderTreeOf, useFolderTree } from './tree';
import { useTreeCommands } from './tree-commands';
import { findRow, rowElement } from './tree-dom';
import { offerMoveUndo } from './moved';
import { useTreeDrop } from './tree-drop';
import { onTreeKeyDown } from './tree-keys';
import { useTreeSelection } from './tree-selection';
import { useTreeUsage, type TreeSource } from './tree-usage';
import { TreeDialogs } from './TreeDialogs';
import { TreeMenus } from './TreeMenus';
import { useFolderTreeActions } from './use-folder-tree-actions';
import { useVirtualTreeRows } from './use-virtual-tree-rows';

export interface FolderTreeProps {
  /** The open note. */
  readonly activeId: string | null;
  /** The folder new notes and folders go into (null: the top level). */
  readonly currentFolder: string | null;
  readonly onCurrentFolderChange: (folderId: string | null) => void;
  /**
   * False while the sidebar is an icon rail (A508): the tree is hidden, so bringing the open
   * note's row into view waits until it shows again.
   */
  readonly shown?: boolean;
  /**
   * Whether this tree answers the tree commands (T50, A862): with several sources side by side,
   * the one in use does (default true); the others yield to it.
   */
  readonly active?: boolean;
  /** Incremented by the notebook's + → Folder menu to create a top-level folder here. */
  readonly newTopFolderToken?: number | undefined;
}

/**
 * The sidebar's folder tree (T7): folders and notes from the WorkspaceDoc,
 * per-folder sort modes, drag-and-drop and keyboard moves. A WAI-ARIA tree
 * with a roving tab stop: ↑/↓ move, ←/→ close and open, Enter opens,
 * Alt+↑/↓ reorders, F2 renames and Delete deletes a folder. Row events are
 * handled once, on the tree.
 *
 * Notes can be selected (T42, A570): Shift-click or Shift+↑/↓ for a range,
 * ⌘-click (Ctrl-click off a Mac) or Space for one more. Right-click, the
 * context-menu key or Shift+F10 opens an in-app menu: Move to folder… and
 * Move to Trash for the selected notes, New Note Here, Rename and Delete for a folder. A click
 * below the rows chooses the top level (T52: the Top Level button went).
 */
export function FolderTree({
  activeId,
  currentFolder,
  onCurrentFolderChange,
  shown = true,
  active = true,
  newTopFolderToken,
}: FolderTreeProps) {
  const notes = useNotes();
  const noteList = useNoteList();
  const workspace = useWorkspace();
  const renameKeys = useKeys('folder.rename');
  const deleteKeys = useKeys('folder.delete');
  const { snapshot, loaded } = useWorkspaceState();
  const [expanded, setExpanded] = useExpanded();
  const { tree } = useFolderTree(true);
  /** Why the open folders change next (PEN-177): a click, a key, or the app revealing a note. */
  const cause = useRef<TreeSource>('click');
  const keyConflicts = useMemo(() => {
    const idsByKey = findKeyConflicts(noteList);
    const byId = new Map(noteList.map((entry) => [entry.id, entry] as const));
    const map = new Map<string, typeof noteList>();
    for (const [key, ids] of idsByKey) {
      map.set(key, ids.map((id) => byId.get(id)!).filter(Boolean));
    }
    return map;
  }, [noteList]);
  const conflictKeys = useMemo(() => new Set(keyConflicts.keys()), [keyConflicts]);
  // Keys, their conflicts and the folder menu's key items while Note Keys is on here (PEN-389).
  const keysOn = useFeatureOn('noteKeys');
  const rows = useMemo(
    () => visibleRows(tree, expanded, conflictKeys, keysOn),
    [tree, expanded, conflictKeys, keysOn],
  );
  const current = currentFolder !== null && tree.byId.has(currentFolder) ? currentFolder : null;

  const [focusKey, setFocusKey] = useState<string | null>(null);
  // The other open notebooks, which a note or folder can move or be copied to (T68, #230).
  const source = useSource();
  const sourcesState = useSourcesState();
  const others = sourcesState.all.filter((each) => each !== source);
  const selection = useTreeSelection(rows, activeId);
  const {
    selected,
    setSelection,
    setAnchor,
    pickedFolders,
    setPicked,
    pickAnchor,
    setPickAnchor,
    menu,
    setMenu,
  } = selection;
  const treeRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<string | null>(null);
  const revealed = useRef<string | null>(null);
  /** The open note was just revealed: its row scrolls into view once it shows. */
  const scrollToActive = useRef(false);
  const copyAgentReference = useCopyAgentReference();

  const focusRow = (key: string) => {
    setFocusKey(key);
    pendingFocus.current = key;
    findRow(treeRef.current, key)?.focus();
  };

  const freshTree = () => folderTreeOf(workspace.getState().snapshot, noteList, workspace).tree;

  const actions = useFolderTreeActions({
    activeId,
    current,
    onCurrentFolderChange,
    source,
    notes,
    noteList,
    workspace,
    snapshot,
    tree,
    rows,
    setExpanded,
    selection,
    cause,
    pendingFocus,
    focusRow,
    freshTree,
  });

  // Open the folders around the open note, once per note and place (so they can still be
  // closed, and open again when it moves), once the workspace says where it is, and bring
  // its row into view (T39).
  // Reveal in Sidebar (PEN-140): the open note's folders again, its row scrolled to and focused.
  const [revealAsked, setRevealAsked] = useState(0);
  const revealFor = useRef<string | null>(null);
  useOnRevealNote((id) => {
    revealFor.current = id;
    setRevealAsked((count) => count + 1);
  });
  useEffect(() => {
    if (!activeId) return;
    void revealAsked;
    if (revealFor.current === activeId) {
      revealFor.current = null;
      revealed.current = null;
      const key = rowKey({ kind: 'note', id: activeId });
      pendingFocus.current = key;
      const element = findRow(treeRef.current, key);
      if (element) {
        pendingFocus.current = null;
        element.focus();
      }
    }
    const around = revealFolders(activeId, snapshot, tree, loaded);
    if (around === null) return;
    const place = `${activeId} in ${around.join('/')}`;
    if (revealed.current === place) return;
    revealed.current = place;
    if (around.some((id) => !expanded.has(id))) {
      cause.current = 'reveal';
      setExpanded(around, true);
    }
    scrollToActive.current = true;
  }, [activeId, snapshot, tree, loaded, expanded, setExpanded, revealAsked]);
  useEffect(() => {
    if (!scrollToActive.current || !activeId || !shown) return;
    const row = treeRef.current?.querySelector<HTMLElement>(
      `[data-key="${rowKey({ kind: 'note', id: activeId })}"]`,
    );
    if (!row) return;
    scrollToActive.current = false;
    row.scrollIntoView?.({ block: 'nearest' });
  }, [rows, activeId, shown]);

  // Folders opened and closed, by their refs (PEN-177): whatever changed the open set, with why.
  useTreeUsage(tree, expanded, cause);

  // Focus asked for before its row existed (a new folder, a reordered row) lands once it renders.
  useLayoutEffect(() => {
    const key = pendingFocus.current;
    const element = key ? findRow(treeRef.current, key) : null;
    if (!element) return;
    pendingFocus.current = null;
    if (document.activeElement !== element) element.focus();
  });

  // A folder bookmark chosen in Quick Access (PEN-370): this tree shows it when it holds it.
  useEffect(() => {
    const take = () => {
      const asked = revealedFolder();
      if (!asked || !tree.byId.has(asked.folderId)) return;
      tookFolder(asked.folderId);
      const around = ancestors(tree, { kind: 'folder', id: asked.folderId });
      if (around.some((id) => !expanded.has(id))) setExpanded(around, true);
      onCurrentFolderChange(asked.folderId);
      const key = rowKey({ kind: 'folder', id: asked.folderId });
      focusRow(key);
      requestAnimationFrame(() =>
        findRow(treeRef.current, key)?.scrollIntoView?.({ block: 'nearest' }),
      );
    };
    take();
    return subscribeRevealFolder(take);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, expanded, setExpanded]);

  const handledTopFolder = useRef(0);
  useEffect(() => {
    if (!newTopFolderToken || newTopFolderToken === handledTopFolder.current) return;
    handledTopFolder.current = newTopFolderToken;
    revealNotebooks();
    actions.setDraft({ mode: 'create', parentId: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newTopFolderToken]);

  const rowOf = (element: HTMLElement | null): Row | undefined =>
    element ? rows.find((row) => row.key === element.dataset.key) : undefined;

  useTreeCommands({
    active,
    tree,
    treeRef,
    rowOf,
    run: actions.run,
    focusRow,
    current,
    workspace,
    startCreate: actions.startCreate,
    onCurrentFolderChange,
    startRename: (id) => actions.setDraft({ mode: 'rename', id }),
    askDelete: actions.askDelete,
  });

  // --- keyboard & pointer ---

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    cause.current = 'key';
    onTreeKeyDown(event, {
      rows,
      rowOf,
      selection,
      focusRow,
      setExpanded,
      openNote: actions.openNote,
      activateFolder: actions.activateFolder,
    });
  };

  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('input')) return;
    const key = rowElement(event)?.dataset.key;
    if (key) setFocusKey(key);
  };

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    cause.current = 'click';
    const target = event.target as HTMLElement;
    // Rows not drawn yet (a fast scroll) are no top level to click.
    if (target.closest('input, .row-actions, .tree-gap')) return;
    const row = rowOf(rowElement(event));
    if (!row) {
      // The space below the rows is the top level (T52): new notes and folders go there.
      if (!target.closest('[role="treeitem"]')) onCurrentFolderChange(null);
      return;
    }
    if (row.kind === 'folder') {
      // The second click of a double-click (rename) leaves the folder as it is.
      if (event.detail > 1) return;
      if (target.closest('.twisty')) {
        setExpanded([row.id]);
        return;
      }
      // Folders are picked like notes (T68, #230): Shift for a range, ⌘ (Ctrl) for one more.
      if (event.button === 0 && event.shiftKey && !event.altKey) {
        event.preventDefault();
        selection.pickRange(row);
        return;
      }
      if (event.button === 0 && isToggleClick(event, isApplePlatform()) && !event.altKey) {
        event.preventDefault();
        setPicked(toggled(pickedFolders, row.id));
        setPickAnchor(row.key);
        return;
      }
      setPicked([]);
      setPickAnchor(row.key);
      actions.activateFolder(row);
      return;
    }
    const click = treeNoteClick(event, {
      apple: isApplePlatform(),
      tabs: hasTabs(),
      picked: selected.length + pickedFolders.length,
    });
    if (click === null) return;
    event.preventDefault();
    switch (click) {
      case 'window':
        openNoteWindow(row.id);
        return;
      case 'background':
      case 'foreground':
        openPath(notePath(row.id), click, REVEAL);
        return;
      case 'range':
        if (pickedFolders.length > 0 || pickAnchor?.startsWith('folder:')) selection.pickRange(row);
        else selection.selectRange(row);
        return;
      case 'toggle':
        selection.toggleSelected(row);
        setPickAnchor(row.key);
        return;
      case 'current':
        setSelection([row.id]);
        setAnchor(row.id);
        setPicked([]);
        setPickAnchor(row.key);
        actions.openNote(row);
    }
  };

  /** A middle click on a note opens it in a new tab behind this one (PEN-140, A1498). */
  const onAuxClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 1 || !hasTabs()) return;
    const row = rowOf(rowElement(event));
    if (row?.kind !== 'note') return;
    event.preventDefault();
    openPath(notePath(row.id), 'background', REVEAL);
  };

  const onContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('input')) return;
    const element = rowElement(event);
    const row = rowOf(element);
    if (!row || !element) return;
    event.preventDefault();
    element.focus();
    selection.openMenu(row, event.clientX, event.clientY);
  };

  const onDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('input, .row-actions')) return;
    const row = rowOf(rowElement(event));
    if (row?.kind === 'folder') actions.setDraft({ mode: 'rename', id: row.id });
  };

  const drop = useTreeDrop({
    tree,
    treeRef,
    source,
    expanded,
    onExpandFolder: (folderId) => {
      cause.current = 'click';
      setExpanded([folderId], true);
    },
    rowOf,
    selected,
    setSelection,
    pickedFolders,
    setPicked,
    run: actions.run,
    freshTree,
    onClash: (plan, existing) => {
      if (plan.type === 'move') actions.setDialog({ kind: 'clash', plan, existing });
    },
    onCrossNotebookDrop: actions.handleCrossNotebookDrop,
    onMoved: (before) => offerMoveUndo(workspace, before, freshTree()),
    onMessage: actions.say,
    focusRow,
  });

  const content = useVirtualTreeRows({
    treeRef,
    rows,
    focusKey,
    activeId,
    current,
    folderOfNote: actions.folderOfNote,
    renameKeys,
    deleteKeys,
    dropHint: drop.dropHint,
    draggingKeys: drop.draggingKeys,
    draft: actions.draft,
    renamingNote: actions.renamingNote,
    pickedFolders,
    selected,
    newMenuFolderId: actions.newMenu?.folderId ?? null,
    commitDraft: actions.commitDraft,
    cancelDraft: actions.cancelDraft,
    commitNoteRename: actions.commitNoteRename,
    cancelNoteRename: actions.cancelNoteRename,
    rowNewMenu: actions.rowNewMenu,
  });

  const loading = !notes.isLoaded && !loaded;
  const empty = rows.length === 0 && actions.draft === null;

  return (
    <div className="folders">
      {keysOn && keyConflicts.size > 0 ? (
        <div className="tree-key-conflicts-bar" role="status" data-testid="tree-key-conflicts">
          <div className="tree-key-conflicts-head">
            <Icon name="warning" size={13} />
            <span>{counted(keyConflicts.size, 'Key Conflict')}</span>
          </div>
          {[...keyConflicts.entries()].map(([dupKey, conflicting]) =>
            conflicting.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="tree-key-conflicts-item"
                data-ui="item"
                data-event="tree.key-conflict.open"
                onClick={() => navigate(notePath(entry.id))}
              >
                <span className="pm-key-chip pm-key-chip-conflict">{dupKey}</span>
                <span className="tree-label">{displayTitle(entry.title)}</span>
              </button>
            )),
          )}
        </div>
      ) : null}
      {loading ? (
        <p className="list-empty loading" role="status">
          <span className="spinner" aria-hidden="true" />
          Loading notes…
        </p>
      ) : (
        <div
          ref={treeRef}
          className="tree"
          role="tree"
          aria-label="Folders and notes"
          aria-multiselectable="true"
          data-testid="note-list"
          data-drop={drop.dropHint === 'root' ? 'inside' : undefined}
          data-tree-dragging={drop.isTreeDragging ? 'true' : undefined}
          onKeyDown={onKeyDown}
          onFocus={onFocus}
          onClick={onClick}
          onAuxClick={onAuxClick}
          onMouseDown={(event) => {
            // A middle click opens a tab, not the page's autoscroll.
            if (event.button === 1 && hasTabs()) event.preventDefault();
          }}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}
          onDragStart={drop.onDragStart}
          onDragEnd={drop.onDragEnd}
          onDragOver={drop.onDragOver}
          onDragLeave={drop.onDragLeave}
          onDrop={drop.onDrop}
        >
          {empty ? <p className="list-empty">No notes yet.</p> : content}
          <div className="tree-end" data-testid="tree-root-drop" aria-hidden="true">
            {drop.isTreeDragging ? <span className="tree-end-hint">Move to Top Level</span> : null}
          </div>
        </div>
      )}
      <TreeMenus
        menu={menu}
        newMenu={actions.newMenu}
        newMenuAnchor={actions.newMenuAnchor}
        tree={tree}
        workspace={workspace}
        keysOn={keysOn}
        hasOthers={others.length > 0}
        guidedNewBase={actions.guidedNewBase}
        titleOf={actions.titleOf}
        folderOfNote={actions.folderOfNote}
        say={actions.say}
        copyAgentReference={copyAgentReference}
        onCloseMenu={actions.closeMenu}
        onClearMenu={() => setMenu(null)}
        onCloseNewMenu={actions.closeNewMenu}
        onOpenDialog={actions.setDialog}
        onStartFolderRename={(id) => actions.setDraft({ mode: 'rename', id })}
        onStartNoteRename={actions.setRenamingNote}
        onDuplicate={actions.duplicate}
        onAskTransfer={actions.askTransfer}
        onNewNoteIn={actions.newNoteIn}
        onNewBaseIn={actions.newBaseIn}
        onNewItemIn={actions.newItemIn}
        onNewFolderIn={actions.newFolderIn}
        onMoveSelected={actions.moveSelected}
        onTagNotes={actions.tagNotes}
        onTrashNotes={actions.trashNotes}
      />
      <TreeDialogs
        dialog={actions.dialog}
        onClose={() => actions.setDialog(null)}
        tree={tree}
        workspace={workspace}
        notes={notes}
        noteList={noteList}
        others={others}
        titleOf={actions.titleOf}
        focusRow={focusRow}
        onRunTransfer={actions.runTransfer}
        onResolveClash={actions.resolveClash}
        onApplyTag={actions.applyTag}
        onTrashFolder={actions.trashFolder}
      />
    </div>
  );
}
