import { Icon } from '@penmoss/ui/icons';
import type { KindManifest } from '@penmoss/plugins';
import { NewMenuItems } from './NewMenuItems';
import { newItemRequest } from '../plugins/new-item-request';
import { useStartNewBase } from '../bases/start-new-base';
import type { FolderNode } from '@penmoss/core/workspace';
import { FOLDER_TRASH_DAYS, WorkspaceError } from '@penmoss/model/workspace';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { ariaKeyShortcuts, isApplePlatform } from '@penmoss/editor/keys';
import { useKeys } from '../commands/hooks';
import { setTitle } from '@penmoss/model/note';
import { useNotes } from '../notes/hooks';
import { oneLineTitle } from '@penmoss/model/title';
import { REVEAL, hasTabs, navigate, notePath, openPath } from '../router';
import { closeTabsOfTrashed } from '../tabs/trash';
import { openNoteWindow } from '../window/open';
import { COPIED_AGENT_REFERENCE, useCopyAgentReference } from '../notes/agent-reference';
import { useBookmarks, useQuickAccess } from '../notes/quick-access';
import {
  MAX_BOOKMARKS,
  findBookmark,
  newBookmarkId,
  type Bookmark,
} from '@penmoss/core/quick-access';

/** A folder as a Quick Access bookmark (PEN-370). */
const folderBookmark = (folderId: string): Bookmark => ({
  kind: 'folder',
  id: newBookmarkId('folder'),
  folderId,
});
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { DescribeAllDialog } from '../notes/DescribeAllDialog';
import { ContextMenu } from '../shell/ContextMenu';
import { IconMenuItems } from '../plugins/ItemIcons';
import { OpenNoteItems } from '../shell/OpenNoteItems';
import { MenuItem, SubMenu } from '../shell/Menu';
import { trashAll, trashedNote } from '../trash/trashed';
import { counted } from '@penmoss/core/words';
import { findKeyConflicts } from '@penmoss/core/keys';
import { changeTagInDoc, setFrontmatterTag } from '@penmoss/model/tags';
import { TagNotesDialog, type TagNotesTarget } from '../tags/TagNotesDialog';
import { FolderClashDialog, type ClashChoice } from './FolderClashDialog';
import { FolderKeysDialog } from './FolderKeysDialog';
import { MigrateKeysDialog } from './MigrateKeysDialog';
import { moveRequest } from './move-request';
import { isToggleClick, notesLabel, notesNamed, toggled, treeNoteClick } from './selection';
import { duplicateNote, itemsCount, transfer, type TransferResult } from './transfer';
import { useExpanded } from './expanded';
import { revealedFolder, subscribeRevealFolder, tookFolder } from './reveal-folder';
import { recordTreeOpen, useTreeUsage, type TreeSource } from './tree-usage';
import {
  TransferMenuItems,
  TransferButtons,
  TransferPicker,
  type Transferring,
} from './TreeTransfer';
import { useWorkspace, useWorkspaceState } from './hooks';
import { folderTreeOf, useFolderTree } from './tree';
import { useNoteList } from '../notes/hooks';
import { useTreeCommands } from './tree-commands';
import { type DragSession } from './drag-session';
import { useTreeDrop } from './tree-drop';
import { onTreeKeyDown } from './tree-keys';
import { useTreeSelection } from './tree-selection';
import { useDrawnRows } from './virtual-rows';
import { findRow, rowElement } from './tree-dom';
import { EmptyFolderRow, FolderTreeRow, NewFolderRow, NoteTreeRow, type RowPlace } from './TreeRow';
import { revealNotebooks, useOnRevealNote } from '../shell/reveal-notebooks';
import { showToast, type ToastTone } from '../toasts/toasts';
import { useSource, useSourcesState } from '../sources/hooks';
import { randomNoteOf } from '../composer/random-note';
import type { Source } from '../sources/registry';
import {
  ancestors,
  planDrop,
  planMoveTo,
  revealFolders,
  rowKey,
  visibleRows,
  type FolderRow,
  type ItemRef,
  type MovePlan,
  type NoteRow,
  type Row,
} from './model';
import { displayTitle } from '@penmoss/core/titles';
import { useFeatureOn } from '../plugins/features';

type Draft =
  | { readonly mode: 'create'; readonly parentId: string | null }
  | { readonly mode: 'rename'; readonly id: string };

const MESSAGE_MS = 6000;
/** The new folder's row while its name is typed. */
const DRAFT_KEY = 'draft';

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
  const [draft, setDraft] = useState<Draft | null>(null);
  /** The note renamed in place, from its menu's Rename (T62 item 13). */
  const [renamingNote, setRenamingNote] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [transferring, setTransferring] = useState<Transferring | null>(null);
  /** Describe Notes Now for a folder (PEN-161). */
  const [describing, setDescribing] = useState<FolderNode | null>(null);
  /** Folder whose Key Counter dialog is open. */
  const [configuringKeys, setConfiguringKeys] = useState<FolderNode | null>(null);
  /** Folder whose Migrate Keys from Titles dialog is open. */
  const [migratingKeys, setMigratingKeys] = useState<FolderNode | null>(null);
  /** Folder whose row + New menu is open. */
  const [newMenu, setNewMenu] = useState<{
    readonly folderId: string;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const newMenuAnchor = useRef<HTMLButtonElement | null>(null);
  // The other open notebooks, which a note or folder can move or be copied to (T68, #230).
  const source = useSource();
  const newBases = useStartNewBase();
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

  // Notes the registry does not know yet only show at the top level (T43 review B2, A767): this
  // window never files a note it did not make; the app that made it files it.

  // Open the folders around the open note, once per note and place (so they can still be
  // closed, and open again when it moves), once the workspace says where it is, and bring
  // its row into view (T39).
  // Reveal in Sidebar (PEN-140): the open note's folders again, its row scrolled to and focused.
  // A tab behind asks before it is the active one (its menu makes it so): the reveal waits for it.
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
      // Its folders open already, no render follows to place the focus: place it now.
      const element = findRow(treeRef.current, key);
      if (element) {
        pendingFocus.current = null;
        element.focus();
      }
    }
    // Read from this device is all there is to wait for (D49): no server copy is on its way.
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

  /** What a tree action did, as a toast at the bottom centre of the window (PEN-63). */
  const say = useCallback(
    (text: string, tone: ToastTone = 'done') =>
      showToast({ text, tone, testId: 'tree-message', ms: MESSAGE_MS }),
    [],
  );
  const copyAgentReference = useCopyAgentReference();
  const quickAccess = useQuickAccess();
  const bookmarks = useBookmarks();

  const focusRow = (key: string) => {
    setFocusKey(key);
    pendingFocus.current = key;
    findRow(treeRef.current, key)?.focus();
  };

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

  const rowOf = (element: HTMLElement | null): Row | undefined =>
    element ? rows.find((row) => row.key === element.dataset.key) : undefined;

  /** Applies a move; says why when it is refused. */
  const run = (plan: MovePlan): boolean => {
    if (plan.type === 'refused') {
      say(plan.reason, 'error');
      return false;
    }
    if (plan.type === 'noop') return false;
    try {
      workspace.apply(plan);
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
      say(`${error.message}.`, 'error');
      return false;
    }
    if (plan.parentId !== null) {
      setExpanded([...ancestors(tree, { kind: 'folder', id: plan.parentId }), plan.parentId], true);
    }
    return true;
  };

  const startCreate = useCallback(() => {
    if (current !== null) setExpanded([current], true);
    revealNotebooks();
    setDraft({ mode: 'create', parentId: current });
  }, [current, setExpanded]);

  const handledTopFolder = useRef(0);
  useEffect(() => {
    if (!newTopFolderToken || newTopFolderToken === handledTopFolder.current) return;
    handledTopFolder.current = newTopFolderToken;
    revealNotebooks();
    setDraft({ mode: 'create', parentId: null });
  }, [newTopFolderToken]);

  /** Asks to delete a folder (ConfirmDelete). */
  const askDelete = useCallback((id: string) => setDeleting(id), []);

  useTreeCommands({
    active,
    tree,
    treeRef,
    rowOf,
    run,
    focusRow,
    current,
    workspace,
    startCreate,
    onCurrentFolderChange,
    startRename: (id) => setDraft({ mode: 'rename', id }),
    askDelete,
  });

  const commitDraft = (name: string) => {
    const active = draft;
    setDraft(null);
    const trimmed = name.trim();
    if (!active) return;
    try {
      if (active.mode === 'create') {
        if (!trimmed) return;
        const id = workspace.createFolder(trimmed, active.parentId);
        onCurrentFolderChange(id);
        focusRow(rowKey({ kind: 'folder', id }));
      } else {
        if (trimmed && trimmed !== tree.byId.get(active.id)?.name) {
          workspace.renameFolder(active.id, trimmed);
        }
        focusRow(rowKey({ kind: 'folder', id: active.id }));
      }
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
      say(`${error.message}.`, 'error');
    }
  };

  const cancelDraft = () => {
    const active = draft;
    setDraft(null);
    if (active?.mode === 'rename') focusRow(rowKey({ kind: 'folder', id: active.id }));
  };

  /** A note's new title from its row, written into the note as its title field would (T62 item 13). */
  const commitNoteRename = (id: string, name: string) => {
    setRenamingNote(null);
    focusRow(rowKey({ kind: 'note', id }));
    const title = oneLineTitle(name).trim();
    const entry = notes.list().find((each) => each.id === id);
    if (!entry || title === entry.title.trim()) return;
    notes
      .editNote(id, (doc) => setTitle(doc, title))
      .catch((error: unknown) => {
        console.error('[tree] could not rename a note', id, error);
        say('Could not rename the note.', 'error');
      });
  };

  const cancelNoteRename = () => {
    const id = renamingNote;
    setRenamingNote(null);
    if (id) focusRow(rowKey({ kind: 'note', id }));
  };

  /** A click or Enter: the note here, or in the tab that has it already (A1574). */
  const openNote = (row: NoteRow) => {
    // A note opened from the tree (PEN-177), by its ref and its folder's.
    recordTreeOpen(tree, row, cause.current === 'key' ? 'key' : 'click');
    onCurrentFolderChange(row.parentId);
    openPath(notePath(row.id), 'current', REVEAL);
  };

  // --- the context menu (A570) ---

  const titleOf = (id: string) =>
    rows.find((row): row is NoteRow => row.kind === 'note' && row.id === id)?.title ?? '';

  /** Closes the menu, focus back on its row (where the picker gives it back too). */
  const closeMenu = () => {
    const key = menu?.rowKey;
    setMenu(null);
    if (key) focusRow(key);
  };

  const moveSelected = (ids: readonly string[]) => {
    closeMenu();
    moveRequest.set(ids);
  };

  /** Closes the folder row's + New menu, returning focus to its row. */
  const closeNewMenu = () => {
    const id = newMenu?.folderId;
    setNewMenu(null);
    newMenuAnchor.current = null;
    if (id) focusRow(rowKey({ kind: 'folder', id }));
  };

  /**
   * A new note in folder `id` (T52, the folder's New Note Here; null, the top level: a top-level
   * note's, T53 item 12), opened; new notes go there next.
   */
  const newNoteIn = (id: string | null) => {
    setMenu(null);
    setNewMenu(null);
    newMenuAnchor.current = null;
    onCurrentFolderChange(id);
    if (id !== null) setExpanded([id], true);
    const noteId = notes.create(new Date(), { folderId: id });
    workspace.registerNote(noteId, id);
    navigate(notePath(noteId));
  };

  // One handler for every folder row's + button, so a row that did not change never draws again
  // (A1788).
  const toggleRowNewMenu = (folderId: string, button: HTMLButtonElement) => {
    setMenu(null);
    setNewMenu((open) => {
      if (open?.folderId === folderId) {
        newMenuAnchor.current = null;
        return null;
      }
      newMenuAnchor.current = button;
      const rect = button.getBoundingClientRect();
      return { folderId, x: rect.left, y: rect.bottom + 4 };
    });
  };
  const latestToggleRowNewMenu = useRef(toggleRowNewMenu);
  useLayoutEffect(() => {
    latestToggleRowNewMenu.current = toggleRowNewMenu;
  });
  const rowNewMenu = useCallback(
    (folderId: string, button: HTMLButtonElement) =>
      latestToggleRowNewMenu.current(folderId, button),
    [],
  );

  /** A new base in `id`, filtered to it (PEN-27: New Base Here). */
  const newBaseIn = (id: string) => {
    setMenu(null);
    setNewMenu(null);
    newMenuAnchor.current = null;
    onCurrentFolderChange(id);
    setExpanded([id], true);
    newBases.start(source, notes, workspace, id);
  };

  /** An item of a plugin's kind in `id` (PEN-296: New Page Here…). */
  const newItemIn = (id: string, pluginId: string, kind: KindManifest) => {
    setMenu(null);
    setNewMenu(null);
    newMenuAnchor.current = null;
    onCurrentFolderChange(id);
    setExpanded([id], true);
    newItemRequest.set({ source, folderId: id, pluginId, kind });
  };

  /** A new folder in `id` (null, the top level), named in place (T53 item 12: New Folder Here). */
  const newFolderIn = (id: string | null) => {
    setMenu(null);
    setNewMenu(null);
    newMenuAnchor.current = null;
    onCurrentFolderChange(id);
    if (id !== null) setExpanded([id], true);
    setDraft({ mode: 'create', parentId: id });
  };

  /** The folder a note is in, as the tree shows it (null at the top level). */
  const folderOfNote = (id: string): string | null => {
    const folderId = snapshot.notes.find((note) => note.id === id)?.folderId ?? null;
    return folderId !== null && tree.byId.has(folderId) ? folderId : null;
  };

  /** To Trash, with Undo (A524): the open note closes first, as its own Move to Trash does. */
  const trashNotes = (ids: readonly string[]) => {
    const moved = ids.map((id) => ({ id, title: titleOf(id) }));
    setMenu(null);
    setSelection([]);
    // Their tabs close (PEN-140, A1501); with no tabs here, the open one goes home.
    if (!closeTabsOfTrashed(ids) && activeId !== null && ids.includes(activeId)) navigate('/');
    const done = trashAll(ids, (id) => notes.deleteNote(id));
    trashedNote.set({ notes: moved, done, from: notes });
  };

  /**
   * Move to Trash on a folder (PEN-311 item 5): its notes, at any depth, go to Trash first, each
   * remembering its folder; then the folder and its subfolders, which keep their notes' ids, so
   * restoring the folder brings them back. A note that would not go stays, moved up.
   */
  const trashFolder = async (folder: FolderNode) => {
    const ids = notesIn(folder);
    if (!closeTabsOfTrashed(ids) && activeId !== null && ids.includes(activeId)) navigate('/');
    const trashed = await trashAll(ids, (id) => notes.deleteNote(id));
    try {
      workspace.deleteFolder(folder.id, trashed);
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
      say(`${error.message}.`, 'error');
      return;
    }
    const parent = folder.effectiveParentId;
    if (current === folder.id) onCurrentFolderChange(parent);
    if (parent !== null) focusRow(rowKey({ kind: 'folder', id: parent }));
    const kept = ids.length - trashed.length;
    say(
      `Moved “${folder.name}”${trashed.length > 0 ? ` and ${counted(trashed.length, 'note')}` : ''} to Trash.${kept > 0 ? ` ${counted(kept, 'note')} couldn’t go, so ${kept === 1 ? 'it' : 'they'} moved up.` : ''}`,
      kept > 0 ? 'error' : undefined,
    );
  };

  /** Add Tag… or Remove Tag… open, and on which notes (PEN-311 item 1). */
  const [tagging, setTagging] = useState<TagNotesTarget | null>(null);
  const tagNotes = (mode: 'add' | 'remove', ids: readonly string[], folder: FolderNode | null) => {
    setMenu(null);
    setTagging({
      mode,
      ids,
      folder: folder !== null,
      name: folder !== null ? folder.name : ids.length === 1 ? titleOf(ids[0]!) : null,
    });
  };
  /** Adds or removes `tag` on each note that needs it; says how many changed. */
  const applyTag = async (target: TagNotesTarget, tag: string) => {
    const tagsOf = (id: string) => noteList.find((entry) => entry.id === id)?.tags ?? [];
    const changing = target.ids.filter(
      (id) => tagsOf(id).includes(tag) !== (target.mode === 'add'),
    );
    await Promise.all(
      changing.map((id) =>
        notes.editNote(id, (doc) => {
          if (target.mode === 'add') setFrontmatterTag(doc, tag, true);
          else changeTagInDoc(doc, { from: tag, to: null, nested: false });
        }),
      ),
    );
    setTagging(null);
    setSelection([]);
    say(
      target.mode === 'add'
        ? `Added #${tag} to ${counted(changing.length, 'note')}.`
        : `Removed #${tag} from ${counted(changing.length, 'note')}.`,
    );
  };

  /** Every note's title in this notebook, for Duplicate's "(copy N)" (T68, #227). */
  const allTitles = () => [
    ...tree.notes.map((note) => note.title),
    ...[...tree.byId.values()].flatMap((folder) => folder.notes.map((note) => note.title)),
  ];

  /** Duplicate (T68, #227): the copy just after the note, opened. */
  const duplicate = (id: string) => {
    setMenu(null);
    void duplicateNote({ notes, workspace }, tree, id, allTitles()).then((copyId) => {
      if (copyId === null) {
        say('That note has not loaded on this Mac yet, so it was not duplicated.', 'error');
        return;
      }
      setSelection([copyId]);
      setAnchor(copyId);
      pendingFocus.current = rowKey({ kind: 'note', id: copyId });
      navigate(notePath(copyId));
    });
  };

  /** Asks where in another notebook to move or copy `items` (T68, #230). */
  const askTransfer = (items: readonly ItemRef[], mode: 'move' | 'copy') => {
    const key = menu?.rowKey ?? '';
    setMenu(null);
    setTransferring({ items, mode, rowKey: key });
  };

  /** Shared execution for Move/Copy to Notebook… and cross-notebook drag-and-drop. */
  const executeTransfer = (options: {
    readonly from: { readonly notes: typeof notes; readonly workspace: typeof workspace };
    readonly to: { readonly notes: typeof notes; readonly workspace: typeof workspace };
    readonly sourceTree: typeof tree;
    readonly items: readonly ItemRef[];
    readonly folderId: string | null;
    readonly mode: 'move' | 'copy';
    readonly tags: boolean;
    readonly targetName: string;
    readonly onDone?: (result: TransferResult) => void;
  }) => {
    const moving = options.mode === 'move';
    const leaving = moving && activeId !== null;
    void transfer({
      from: options.from,
      to: options.to,
      tree: options.sourceTree,
      items: options.items,
      folderId: options.folderId,
      mode: options.mode,
      tags: options.tags,
    }).then(
      (result: TransferResult) => {
        options.onDone?.(result);
        const what = itemsCount(result.notes, result.folders);
        const skipped =
          result.skipped > 0
            ? ` ${result.skipped === 1 ? 'One note has' : `${result.skipped} notes have`} not loaded on this Mac yet and stayed.`
            : '';
        const files =
          result.missingFiles > 0
            ? ` ${result.missingFiles === 1 ? 'One file' : `${result.missingFiles} files`} could not be copied.`
            : '';
        say(`${moving ? 'Moved' : 'Copied'} ${what} to “${options.targetName}”.${skipped}${files}`);
        // The open note moved: its copy opens, in the other notebook.
        const copy = leaving ? result.copies.get(activeId) : undefined;
        if (copy) navigate(notePath(copy));
      },
      (error: unknown) => {
        say(error instanceof Error ? `${error.message}.` : 'Could not finish that.', 'error');
      },
    );
  };

  /**
   * Moves or copies to the chosen notebook and folder; says what happened (T68, #230). A copy
   * takes the tags or not, as the picker's Copy Tags says (A1353).
   */
  const runTransfer = (
    job: Transferring,
    target: Source,
    folderId: string | null,
    tags: boolean,
  ) => {
    setTransferring(null);
    focusRow(job.rowKey);
    executeTransfer({
      from: { notes, workspace },
      to: { notes: target.notes, workspace: target.workspace },
      sourceTree: tree,
      items: job.items,
      folderId,
      mode: job.mode,
      tags,
      targetName: target.name,
      onDone: () => {
        if (job.mode === 'move') {
          setSelection([]);
          setPicked([]);
        }
      },
    });
  };

  /** Click or Enter: choose a folder (opening it); on the chosen folder, open or close it. */
  const activateFolder = (row: FolderRow) => {
    if (row.id === current) {
      setExpanded([row.id]);
      return;
    }
    onCurrentFolderChange(row.id);
    if (!row.expanded) setExpanded([row.id], true);
  };

  // --- keyboard (tree-keys.ts) ---

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    cause.current = 'key';
    onTreeKeyDownWith(event);
  };
  const onTreeKeyDownWith = (event: KeyboardEvent<HTMLDivElement>) =>
    onTreeKeyDown(event, {
      rows,
      rowOf,
      selection,
      focusRow,
      setExpanded,
      openNote,
      activateFolder,
    });

  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('input')) return;
    const key = rowElement(event)?.dataset.key;
    if (key) setFocusKey(key);
  };

  // --- pointer ---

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
      activateFolder(row);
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
        // ⌥-click (Alt-click): the note in a new window (T45, A710). Not the browser's own
        // ⌥-click on the row's link, which downloads it.
        openNoteWindow(row.id);
        return;
      case 'background':
      case 'foreground':
        // ⌘-click (Ctrl-click) on one row: a new tab, the selection as it was (A1570).
        openPath(notePath(row.id), click, REVEAL);
        return;
      case 'range':
        // A range, not a new window (A570); with a folder at its start, folders too (T68).
        if (pickedFolders.length > 0 || pickAnchor?.startsWith('folder:')) selection.pickRange(row);
        else selection.selectRange(row);
        return;
      case 'toggle':
        // One more, or one fewer, while several rows are picked (A570, A1570).
        selection.toggleSelected(row);
        setPickAnchor(row.key);
        return;
      case 'current':
        setSelection([row.id]);
        setAnchor(row.id);
        setPicked([]);
        setPickAnchor(row.key);
        openNote(row);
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
    if (row?.kind === 'folder') setDraft({ mode: 'rename', id: row.id });
  };

  // --- drag and drop (tree-drop.ts) ---

  const freshTree = () => folderTreeOf(workspace.getState().snapshot, noteList).tree;
  /** A folder dropped where one of its name is: asked before it moves (PEN-311 item 10). */
  const [clash, setClash] = useState<{
    readonly plan: Extract<MovePlan, { type: 'move' }>;
    readonly existing: FolderNode;
  } | null>(null);
  const handleCrossNotebookDrop = (session: DragSession, folderId: string | null) => {
    if (!session.source || !source) return;
    executeTransfer({
      from: { notes: session.source.notes, workspace: session.source.workspace },
      to: { notes, workspace },
      sourceTree: session.tree,
      items: session.items,
      folderId,
      mode: 'move',
      tags: true,
      targetName: source.name,
      onDone: () => {
        session.clearSelection();
        if (folderId !== null) {
          setExpanded(
            [...ancestors(freshTree(), { kind: 'folder', id: folderId }), folderId],
            true,
          );
        }
      },
    });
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
    run,
    freshTree,
    onClash: (plan, existing) => {
      if (plan.type === 'move') setClash({ plan, existing });
    },
    onCrossNotebookDrop: handleCrossNotebookDrop,
    onMessage: say,
    focusRow,
  });
  /** Moves every note and folder of `sourceId` into `targetId`, merging same-named folders. */
  const mergeFolder = (sourceId: string, targetId: string) => {
    const source = freshTree().byId.get(sourceId);
    if (!source) return;
    for (const note of source.notes) workspace.apply(planMoveTo(freshTree(), note.id, targetId));
    for (const sub of source.folders) {
      const now = freshTree();
      const twin = now.byId
        .get(targetId)
        ?.folders.find(
          (folder) =>
            folder.name.trim().toLocaleLowerCase() === sub.name.trim().toLocaleLowerCase(),
        );
      if (twin) mergeFolder(sub.id, twin.id);
      else
        workspace.apply(
          planDrop(
            now,
            { kind: 'folder', id: sub.id },
            { kind: 'folder', id: targetId, zone: 'inside' },
          ),
        );
    }
    workspace.removeEmptyFolder(sourceId);
  };
  const resolveClash = (choice: ClashChoice) => {
    if (!clash) return;
    const { plan, existing } = clash;
    setClash(null);
    const moving = tree.byId.get(plan.item.id);
    try {
      if (choice.kind === 'merge') {
        mergeFolder(plan.item.id, existing.id);
        setExpanded(
          [...ancestors(freshTree(), { kind: 'folder', id: existing.id }), existing.id],
          true,
        );
        focusRow(rowKey({ kind: 'folder', id: existing.id }));
        say(`Merged “${moving?.name ?? existing.name}” into “${existing.name}”.`);
        return;
      }
      workspace.renameFolder(
        choice.kind === 'rename-moving' ? plan.item.id : existing.id,
        choice.name,
      );
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
      say(`${error.message}.`, 'error');
      return;
    }
    if (run(plan)) focusRow(rowKey(plan.item));
  };
  const { dropHint } = drop;

  // --- rendering ---

  const tabStop = rows.some((row) => row.key === focusKey) ? focusKey : (rows[0]?.key ?? null);
  const folderKeys = ariaKeyShortcuts([...renameKeys, ...deleteKeys]);
  const deletingNode = deleting === null ? undefined : tree.byId.get(deleting);
  const place = (row: Row, activeGuideDepth: number | undefined): RowPlace => ({
    drop:
      dropHint !== null && dropHint !== 'root' && dropHint.key === row.key
        ? dropHint.zone
        : undefined,
    dragging: drop.draggingKeys.has(row.key),
    activeGuideDepth,
    tabStop: row.key === tabStop,
    draggable: draft === null && renamingNote === null,
  });

  // The folder whose vertical indent guide highlights across its open subtree (VS Code style).
  const activeSubtreeFolderId = current ?? (activeId !== null ? folderOfNote(activeId) : null);
  let activeScopeLevel: number | null = null;
  const activeGuideDepthNow = () => (activeScopeLevel !== null ? activeScopeLevel - 1 : undefined);

  // Every row as something to draw, so only those that show are (A1793, virtual-rows.ts).
  const items: Array<{ readonly key: string; readonly draw: () => ReactNode }> = [];
  const draftRow = (
    parentId: string | null,
    level: number,
    activeGuideDepth: number | undefined,
  ) => {
    if (draft?.mode === 'create' && draft.parentId === parentId) {
      items.push({
        key: DRAFT_KEY,
        draw: () => (
          <NewFolderRow
            key={DRAFT_KEY}
            level={level}
            activeGuideDepth={activeGuideDepth}
            onCommit={commitDraft}
            onCancel={cancelDraft}
          />
        ),
      });
    }
  };
  draftRow(null, 1, undefined);
  for (const row of rows) {
    if (activeScopeLevel !== null && row.level <= activeScopeLevel) {
      activeScopeLevel = null;
    }
    const rowGuideDepth = activeGuideDepthNow();
    if (row.kind === 'folder') {
      const rowPlace = place(row, rowGuideDepth);
      items.push({
        key: row.key,
        draw: () => (
          <FolderTreeRow
            key={row.key}
            row={row}
            place={rowPlace}
            picked={pickedFolders.includes(row.id)}
            chosen={row.id === current}
            menuOpen={newMenu?.folderId === row.id}
            keyShortcuts={folderKeys}
            renaming={draft?.mode === 'rename' && draft.id === row.id}
            onRename={commitDraft}
            onCancelRename={cancelDraft}
            onNewMenu={rowNewMenu}
          />
        ),
      });
      if (row.id === activeSubtreeFolderId) {
        activeScopeLevel = row.level;
      }
      const childGuideDepth = activeGuideDepthNow();
      draftRow(row.id, row.level + 1, childGuideDepth);
      // An open folder with nothing in it says so (#231), where its first row would be.
      if (
        row.expanded &&
        !row.hasChildren &&
        !(draft?.mode === 'create' && draft.parentId === row.id)
      ) {
        const key = `${row.key}:empty`;
        items.push({
          key,
          draw: () => (
            <EmptyFolderRow
              key={key}
              folderId={row.id}
              level={row.level + 1}
              activeGuideDepth={childGuideDepth}
            />
          ),
        });
      }
    } else {
      const rowPlace = place(row, rowGuideDepth);
      items.push({
        key: row.key,
        draw: () => (
          <NoteTreeRow
            key={row.key}
            row={row}
            place={rowPlace}
            selected={selected.includes(row.id)}
            open={row.id === activeId}
            renaming={renamingNote === row.id}
            onRename={(name) => commitNoteRename(row.id, name)}
            onCancelRename={cancelNoteRename}
          />
        ),
      });
    }
  }
  // Drawn wherever they are: focus and the keys go on from the tab stop, the open note's row is
  // scrolled to, and any row renamed or dragged must not go while it is.
  const pinnedKeys = new Set(
    [
      tabStop,
      activeId === null ? null : rowKey({ kind: 'note', id: activeId }),
      renamingNote === null ? null : rowKey({ kind: 'note', id: renamingNote }),
      draft?.mode === 'rename' ? rowKey({ kind: 'folder', id: draft.id }) : null,
      draft?.mode === 'create' ? DRAFT_KEY : null,
      ...drop.draggingKeys,
    ].filter((key): key is string => key !== null),
  );
  const pinned: number[] = [];
  items.forEach((item, index) => {
    if (pinnedKeys.has(item.key)) pinned.push(index);
  });
  const { spans, rowHeight } = useDrawnRows(treeRef, items.length, pinned);
  const content: ReactNode[] = [];
  let drawnTo = 0;
  const gap = (to: number) => {
    if (to > drawnTo) {
      content.push(
        <div
          key={`gap:${drawnTo}`}
          className="tree-gap"
          style={{ height: (to - drawnTo) * rowHeight }}
          aria-hidden="true"
        />,
      );
    }
  };
  for (const span of spans) {
    gap(span.from);
    for (let index = span.from; index < span.to; index++) content.push(items[index]!.draw());
    drawnTo = span.to;
  }
  gap(items.length);

  const loading = !notes.isLoaded && !loaded;
  const empty = rows.length === 0 && draft === null;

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
          data-drop={dropHint === 'root' ? 'inside' : undefined}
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
      {menu ? (
        <ContextMenu
          label={
            menu.target.kind === 'notes'
              ? notesLabel(menu.target.ids.map(titleOf))
              : menu.target.kind === 'items'
                ? itemsCount(
                    menu.target.items.filter((item) => item.kind === 'note').length,
                    menu.target.items.filter((item) => item.kind === 'folder').length,
                  )
                : `Folder ${tree.byId.get(menu.target.id)?.name ?? ''}`
          }
          caption={
            // Several notes: named, as some may be scrolled out of sight (review S1).
            menu.target.kind === 'notes' && menu.target.ids.length > 1
              ? notesNamed(menu.target.ids.map(titleOf))
              : undefined
          }
          x={menu.x}
          y={menu.y}
          onClose={closeMenu}
        >
          {menu.target.kind === 'items' ? (
            <TransferMenuItems
              items={menu.target.items}
              canTransfer={others.length > 0}
              onTransfer={askTransfer}
            />
          ) : menu.target.kind === 'notes' ? (
            <NoteMenuItems
              ids={menu.target.ids}
              onDuplicate={duplicate}
              onTransfer={
                others.length > 0
                  ? (ids, mode) =>
                      askTransfer(
                        ids.map((id) => ({ kind: 'note', id })),
                        mode,
                      )
                  : null
              }
              // Beside the note: in its folder (T53 item 12).
              onNewNote={(id) => newNoteIn(folderOfNote(id))}
              onNewFolder={(id) => newFolderIn(folderOfNote(id))}
              onWindow={(id) => {
                closeMenu();
                openNoteWindow(id);
              }}
              onTab={
                hasTabs()
                  ? (id) => {
                      closeMenu();
                      openPath(notePath(id), 'background', REVEAL);
                    }
                  : null
              }
              onCopyReference={(id) => {
                closeMenu();
                void copyAgentReference(id).then((done) =>
                  // The same words as the note's status, with no full stop (T52).
                  say(
                    done ? COPIED_AGENT_REFERENCE : 'Could not copy the agent reference',
                    done ? 'done' : 'error',
                  ),
                );
              }}
              quickAccess={quickAccess.canChange ? quickAccess.pinned : null}
              onPin={(id) => {
                closeMenu();
                if (!quickAccess.toggle(id))
                  say(
                    `Quick Access is full: it holds ${MAX_BOOKMARKS} bookmarks. Remove one to pin this note.`,
                    'error',
                  );
              }}
              onRename={(id) => {
                setMenu(null);
                setRenamingNote(id);
              }}
              onMove={moveSelected}
              onTag={(mode, ids) => tagNotes(mode, ids, null)}
              onTrash={trashNotes}
              onClose={closeMenu}
            />
          ) : (
            <FolderMenuItems
              id={menu.target.id}
              bookmarked={
                bookmarks.canChange
                  ? findBookmark(bookmarks.list, folderBookmark(menu.target.id)) !== null
                  : null
              }
              onBookmark={(id) => {
                setMenu(null);
                const found = findBookmark(bookmarks.list, folderBookmark(id));
                if (found) bookmarks.remove(found.id);
                else if (!bookmarks.add(folderBookmark(id)))
                  say(
                    `Quick Access is full: it holds ${MAX_BOOKMARKS} bookmarks. Remove one to add this folder.`,
                    'error',
                  );
              }}
              ai={tree.byId.get(menu.target.id)?.aiDescription ?? 'inherit'}
              onAi={(id, value) => {
                setMenu(null);
                workspace.setFolderAiDescription(id, value);
              }}
              onDescribeAll={(id) => {
                setMenu(null);
                setDescribing(tree.byId.get(id) ?? null);
              }}
              onKeys={
                keysOn
                  ? (id) => {
                      setMenu(null);
                      setConfiguringKeys(tree.byId.get(id) ?? null);
                    }
                  : undefined
              }
              onMigrateKeys={
                keysOn
                  ? (id) => {
                      setMenu(null);
                      setMigratingKeys(tree.byId.get(id) ?? null);
                    }
                  : undefined
              }
              onNewNote={newNoteIn}
              onNewBase={newBaseIn}
              onNewItem={newItemIn}
              guidedNewBase={newBases.guided}
              onNewFolder={newFolderIn}
              onTransfer={
                others.length > 0 ? (id, mode) => askTransfer([{ kind: 'folder', id }], mode) : null
              }
              onRename={(id) => {
                setMenu(null);
                setDraft({ mode: 'rename', id });
              }}
              onTag={(mode, id) => {
                const folder = tree.byId.get(id);
                if (folder) tagNotes(mode, notesIn(folder), folder);
              }}
              onDelete={(id) => {
                setMenu(null);
                askDelete(id);
              }}
              onClose={closeMenu}
            />
          )}
        </ContextMenu>
      ) : null}
      {newMenu ? (
        <ContextMenu
          label={`New in ${tree.byId.get(newMenu.folderId)?.name ?? 'Folder'}`}
          x={newMenu.x}
          y={newMenu.y}
          anchor={newMenuAnchor}
          onClose={closeNewMenu}
        >
          <NewMenuItems
            scope="folder"
            testId="folder-new"
            guidedNewBase={newBases.guided}
            onNewNote={() => newNoteIn(newMenu.folderId)}
            onNewBase={() => newBaseIn(newMenu.folderId)}
            onNewItem={(pluginId, kind) => newItemIn(newMenu.folderId, pluginId, kind)}
            onNewFolder={() => newFolderIn(newMenu.folderId)}
            folderId={newMenu.folderId}
          />
        </ContextMenu>
      ) : null}
      {describing ? (
        <DescribeAllDialog
          name={describing.name}
          noteIds={notesIn(describing)}
          onClose={() => setDescribing(null)}
        />
      ) : null}
      {configuringKeys ? (
        <FolderKeysDialog
          folderName={configuringKeys.name}
          currentPrefix={configuringKeys.keyPrefix ?? null}
          currentFloor={configuringKeys.keyFloor ?? 0}
          currentInherit={configuringKeys.keyInherit !== false}
          inheritedFrom={(() => {
            const parent = configuringKeys.parentId
              ? workspace.effectiveKeyConfig(configuringKeys.parentId)
              : null;
            if (!parent) return null;
            return {
              folderName: tree.byId.get(parent.folderId)?.name ?? 'Parent Folder',
              prefix: parent.config.prefix,
            };
          })()}
          nextPreview={(prefix, floor) => notes.nextKeyFor(prefix, floor).key}
          onSave={(config) => {
            workspace.setFolderKeys(configuringKeys.id, config);
            setConfiguringKeys(null);
          }}
          onCancel={() => setConfiguringKeys(null)}
        />
      ) : null}
      {migratingKeys ? (
        <MigrateKeysDialog
          folderName={migratingKeys.name}
          defaultPrefix={workspace.effectiveKeyConfig(migratingKeys.id)?.config.prefix ?? null}
          preview={(prefix) => notes.migrateFolderKeys(notesIn(migratingKeys), prefix, false)}
          onApply={async (prefix) => {
            const result = await notes.migrateFolderKeys(notesIn(migratingKeys), prefix, true);
            if (result.prefix && result.items.length > 0) {
              const existing = workspace.effectiveKeyConfig(migratingKeys.id);
              if (existing && existing.config.prefix === result.prefix) {
                workspace.raiseFolderKeyFloor(existing.folderId, result.floor);
              } else {
                workspace.setFolderKeys(migratingKeys.id, {
                  prefix: result.prefix,
                  floor: result.floor,
                  inherit: true,
                });
              }
            }
            setMigratingKeys(null);
          }}
          onCancel={() => setMigratingKeys(null)}
        />
      ) : null}
      {transferring ? (
        <TransferPicker
          job={transferring}
          others={others}
          title={
            transferring.items.length === 1
              ? transferring.items[0]!.kind === 'note'
                ? displayTitle(titleOf(transferring.items[0]!.id))
                : (tree.byId.get(transferring.items[0]!.id)?.name ?? 'Folder')
              : itemsCount(
                  transferring.items.filter((item) => item.kind === 'note').length,
                  transferring.items.filter((item) => item.kind === 'folder').length,
                )
          }
          onChoose={(target, folderId, tags) => runTransfer(transferring, target, folderId, tags)}
          onClose={() => {
            setTransferring(null);
            focusRow(transferring.rowKey);
          }}
        />
      ) : null}
      {clash ? (
        <FolderClashDialog
          name={clash.existing.name}
          destination={
            clash.plan.parentId === null
              ? 'the top level'
              : `“${tree.byId.get(clash.plan.parentId)?.name ?? 'Folder'}”`
          }
          taken={(clash.plan.parentId === null
            ? tree.folders
            : (tree.byId.get(clash.plan.parentId)?.folders ?? [])
          ).map((folder) => folder.name)}
          onChoose={resolveClash}
          onCancel={() => {
            const item = clash.plan.item;
            setClash(null);
            focusRow(rowKey(item));
          }}
        />
      ) : null}
      {tagging ? (
        <TagNotesDialog
          target={tagging}
          tagsOf={(id) => noteList.find((entry) => entry.id === id)?.tags ?? []}
          allNotes={noteList.map((entry) => entry.tags)}
          onApply={(tag) => applyTag(tagging, tag)}
          onCancel={() => setTagging(null)}
        />
      ) : null}
      {deletingNode ? (
        <ConfirmDelete
          folder={deletingNode}
          onCancel={() => {
            setDeleting(null);
            focusRow(rowKey({ kind: 'folder', id: deletingNode.id }));
          }}
          onConfirm={() => {
            setDeleting(null);
            void trashFolder(deletingNode);
          }}
        />
      ) : null}
    </div>
  );
}

/** The context menu's items for one note or several (A570). */
function NoteMenuItems({
  ids,
  onDuplicate,
  onTransfer,
  onNewNote,
  onNewFolder,
  onWindow,
  onTab,
  onCopyReference,
  quickAccess,
  onPin,
  onRename,
  onMove,
  onTag,
  onTrash,
  onClose,
}: {
  ids: readonly string[];
  /** A copy of one note just after it (T68, #227). */
  onDuplicate: (id: string) => void;
  /** To another open notebook (T68, #230); null with no other notebook open. */
  onTransfer: ((ids: readonly string[], mode: 'move' | 'copy') => void) | null;
  /** A new note or folder beside one note, in its folder (T53 item 12). */
  onNewNote: (id: string) => void;
  onNewFolder: (id: string) => void;
  /** One note in a new window (T45); a browser opens one window per click. */
  onWindow: (id: string) => void;
  /** One note in a new tab behind this one (PEN-140); null in a window with no tabs. */
  onTab: ((id: string) => void) | null;
  /** One note's reference for an agent conversation (T52 item 4), on the clipboard. */
  onCopyReference: (id: string) => void;
  /** Whether a note is in Quick Access; null until the list can change (feedback of 6 Nov). */
  quickAccess: ((id: string) => boolean) | null;
  /** One note pinned to Quick Access, or unpinned from it. */
  onPin: (id: string) => void;
  /** One note's title edited in its row (T62 item 13). */
  onRename: (id: string) => void;
  onMove: (ids: readonly string[]) => void;
  /** Add Tag… or Remove Tag… on them (PEN-311 item 1). */
  onTag: (mode: 'add' | 'remove', ids: readonly string[]) => void;
  onTrash: (ids: readonly string[]) => void;
  /** Closes the menu (Set Icon… opens the icon picker after it, PEN-371). */
  onClose: () => void;
}) {
  const several = ids.length > 1;
  const only = several ? null : (ids[0] ?? null);
  return (
    <>
      {only ? (
        <>
          {/* The open group leads, then New's Note and Folder (Ryan, A1571; PEN-341). */}
          <OpenNoteItems
            testIdPrefix="note"
            onTab={onTab ? () => onTab(only) : null}
            onWindow={() => onWindow(only)}
          />
          <SubMenu icon="plus" label="New" data-testid="note-new" data-event="tree.note-menu.new">
            <MenuItem
              icon="file"
              data-testid="note-new-note"
              data-event="tree.note-menu.new-note"
              onClick={() => onNewNote(only)}
            >
              Note
            </MenuItem>
            <MenuItem
              icon="folderPlus"
              data-testid="note-new-folder"
              data-event="tree.note-menu.new-folder"
              onClick={() => onNewFolder(only)}
            >
              Folder
            </MenuItem>
          </SubMenu>
          <div className="menu-sep" role="separator" />
          <MenuItem
            icon="agentRef"
            onClick={() => onCopyReference(only)}
            data-testid="note-menu-copy-agent-reference"
            data-event="tree.note-menu.copy-agent-reference"
          >
            Copy Agent Reference
          </MenuItem>
          <MenuItem
            icon="pin"
            data-testid="note-menu-quick-access"
            data-event={
              quickAccess?.(only)
                ? 'tree.note-menu.quick-access.unpin'
                : 'tree.note-menu.quick-access.pin'
            }
            disabled={quickAccess === null}
            onClick={() => onPin(only)}
          >
            {quickAccess?.(only) ? 'Unpin from Quick Access' : 'Pin to Quick Access'}
          </MenuItem>
          <div className="menu-sep" role="separator" />
          <MenuItem
            icon="pencil"
            data-testid="note-menu-rename"
            data-event="tree.note-menu.rename"
            onClick={() => onRename(only)}
          >
            Rename
          </MenuItem>
          <MenuItem
            icon="copy"
            data-testid="note-menu-duplicate"
            data-event="tree.note-menu.duplicate"
            onClick={() => onDuplicate(only)}
          >
            Duplicate
          </MenuItem>
          <IconMenuItems
            target="note"
            id={only}
            testIdPrefix="note-menu"
            separated={false}
            onDone={onClose}
          />
        </>
      ) : null}
      <MenuItem icon="folder" data-event="tree.note-menu.move" onClick={() => onMove(ids)}>
        {several ? `Move ${ids.length} Notes…` : 'Move to Folder…'}
      </MenuItem>
      {onTransfer ? (
        <TransferButtons
          noun={several ? `${ids.length} Notes` : null}
          onTransfer={(mode) => onTransfer(ids, mode)}
        />
      ) : null}
      <div className="menu-sep" role="separator" />
      <MenuItem
        icon="hash"
        data-testid="note-menu-add-tag"
        data-event="tree.note-menu.add-tag"
        onClick={() => onTag('add', ids)}
      >
        Add Tag…
      </MenuItem>
      <MenuItem
        icon="hash"
        data-testid="note-menu-remove-tag"
        data-event="tree.note-menu.remove-tag"
        onClick={() => onTag('remove', ids)}
      >
        Remove Tag…
      </MenuItem>
      <div className="menu-sep" role="separator" />
      <MenuItem icon="trash" danger data-event="tree.note-menu.trash" onClick={() => onTrash(ids)}>
        {several ? `Move ${ids.length} Notes to Trash` : 'Move to Trash'}
      </MenuItem>
    </>
  );
}

/**
 * The context menu's items for a folder (A570): New Note Here (T52) and New Folder Here (T53),
 * the row's Rename and Delete.
 */
function FolderMenuItems({
  id,
  bookmarked,
  onBookmark,
  ai,
  onAi,
  onDescribeAll,
  onKeys,
  onMigrateKeys,
  onNewNote,
  onNewBase,
  onNewItem,
  guidedNewBase,
  onNewFolder,
  onTransfer,
  onRename,
  onTag,
  onDelete,
  onClose,
}: {
  id: string;
  /** Its AI Descriptions value (PEN-161). */
  ai: 'inherit' | 'on' | 'off';
  onAi: (id: string, value: 'inherit' | 'on' | 'off') => void;
  onDescribeAll: (id: string) => void;
  /** Key Counter… and Migrate Keys… (absent while Note Keys is off, PEN-389). */
  onKeys?: ((id: string) => void) | undefined;
  onMigrateKeys?: ((id: string) => void) | undefined;
  onNewNote: (id: string) => void;
  /** A base filtered to the folder (PEN-27, B2). */
  onNewBase: (id: string) => void;
  /** An item of a plugin's kind in the folder (PEN-296). */
  onNewItem: (id: string, pluginId: string, kind: KindManifest) => void;
  /** New Base opens Guided New Base's steps (PEN-274): its item ends in …. */
  guidedNewBase: boolean;
  /** A folder inside it (T53 item 12). */
  onNewFolder: (id: string) => void;
  /** With its notes and subfolders, to another open notebook (T68, #230); null with none. */
  onTransfer: ((id: string, mode: 'move' | 'copy') => void) | null;
  onRename: (id: string) => void;
  /** Add Tag… or Remove Tag… on its notes, at any depth (PEN-311 item 1). */
  onTag: (mode: 'add' | 'remove', id: string) => void;
  onDelete: (id: string) => void;
  /** Whether the folder is in Quick Access (PEN-370); null until the list can change. */
  bookmarked: boolean | null;
  /** The folder added to Quick Access, or removed from it. */
  onBookmark: (id: string) => void;
  /** Closes the menu (Set Icon… opens the icon picker after it, PEN-371). */
  onClose: () => void;
}) {
  const source = useSource();
  return (
    <>
      {/* One New, its flyout every kind of thing the folder can hold (PEN-341). */}
      <SubMenu icon="plus" label="New" data-testid="folder-new" data-event="tree.folder-menu.new">
        <NewMenuItems
          scope="folder"
          testId="folder-new"
          guidedNewBase={guidedNewBase}
          onNewNote={() => onNewNote(id)}
          onNewBase={() => onNewBase(id)}
          onNewItem={(pluginId, kind) => onNewItem(id, pluginId, kind)}
          onNewFolder={() => onNewFolder(id)}
          folderId={id}
        />
      </SubMenu>
      {onTransfer ? (
        <>
          <div className="menu-sep" role="separator" />
          <TransferButtons noun={null} onTransfer={(mode) => onTransfer(id, mode)} />
        </>
      ) : null}
      <div className="menu-sep" role="separator" />
      <MenuItem
        icon="pin"
        data-testid="folder-menu-quick-access"
        data-event={
          bookmarked ? 'tree.folder-menu.quick-access.unpin' : 'tree.folder-menu.quick-access.pin'
        }
        disabled={bookmarked === null}
        onClick={() => onBookmark(id)}
      >
        {bookmarked ? 'Remove from Quick Access' : 'Add to Quick Access'}
      </MenuItem>
      {/* Open Random Note in the folder and its subfolders (PEN-373). */}
      <MenuItem
        icon="file"
        data-testid="folder-menu-random"
        data-event="tree.folder-menu.random-note"
        onClick={() => {
          const note = source ? randomNoteOf(source, { folderId: id }) : null;
          if (note) navigate(notePath(note));
          else
            showToast({
              text: 'No note in this folder yet.',
              tone: 'error',
              testId: 'random-none',
            });
        }}
      >
        Open Random Note
      </MenuItem>
      <div className="menu-sep" role="separator" />
      {/* AI Descriptions for the folder and the folders in it (PEN-161), and Describe Notes Now. */}
      <p className="menu-caption" aria-hidden="true">
        AI Descriptions
      </p>
      {AI_CHOICES.map((choice) => (
        <button
          key={choice.value}
          type="button"
          role="menuitemradio"
          aria-checked={ai === choice.value}
          tabIndex={-1}
          className="menu-item"
          data-ui="item"
          data-event="folder.ai.mode"
          data-testid={`folder-ai-${choice.value}`}
          onClick={() => onAi(id, choice.value)}
        >
          <span className="menu-check" aria-hidden="true">
            {ai === choice.value ? <Icon name="check" /> : null}
          </span>
          <span className="menu-label">{choice.label}</span>
        </button>
      ))}
      <MenuItem
        icon="sparkle"
        data-testid="folder-describe-all"
        data-event="folder.ai.describe-all"
        onClick={() => onDescribeAll(id)}
      >
        Describe Notes Now…
      </MenuItem>
      {onKeys && onMigrateKeys ? (
        <>
          <div className="menu-sep" role="separator" />
          <MenuItem
            icon="hash"
            data-testid="folder-menu-keys"
            data-event="tree.folder-menu.keys"
            onClick={() => onKeys(id)}
          >
            Key Counter…
          </MenuItem>
          <MenuItem
            icon="hash"
            data-testid="folder-menu-migrate-keys"
            data-event="tree.folder-menu.migrate-keys"
            onClick={() => onMigrateKeys(id)}
          >
            Migrate Keys from Titles…
          </MenuItem>
        </>
      ) : null}
      <div className="menu-sep" role="separator" />
      {/* The menu's own icon size, on its items' column; the row's 14px one sat 2px short (A988). */}
      <MenuItem icon="pencil" data-event="tree.folder-menu.rename" onClick={() => onRename(id)}>
        Rename
      </MenuItem>
      <IconMenuItems
        target="folder"
        id={id}
        testIdPrefix="folder-menu"
        separated={false}
        onDone={onClose}
      />
      <div className="menu-sep" role="separator" />
      <MenuItem
        icon="hash"
        data-testid="folder-menu-add-tag"
        data-event="tree.folder-menu.add-tag"
        onClick={() => onTag('add', id)}
      >
        Add Tag…
      </MenuItem>
      <MenuItem
        icon="hash"
        data-testid="folder-menu-remove-tag"
        data-event="tree.folder-menu.remove-tag"
        onClick={() => onTag('remove', id)}
      >
        Remove Tag…
      </MenuItem>
      <div className="menu-sep" role="separator" />
      <MenuItem
        icon="trash"
        danger
        data-event="tree.folder-menu.delete"
        onClick={() => onDelete(id)}
      >
        Move to Trash…
      </MenuItem>
    </>
  );
}

const AI_CHOICES: readonly { readonly value: 'inherit' | 'on' | 'off'; readonly label: string }[] =
  [
    { value: 'inherit', label: 'Inherit' },
    { value: 'on', label: 'On' },
    { value: 'off', label: 'Off' },
  ];

/** Every note in a folder and its subfolders. */
function notesIn(folder: FolderNode): string[] {
  return [...folder.notes.map((note) => note.id), ...folder.folders.flatMap(notesIn)];
}

function ConfirmDelete({
  folder,
  onConfirm,
  onCancel,
}: {
  folder: FolderNode;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const notes = notesIn(folder).length;
  const subfolders = countSubfolders(folder);
  const parts = [
    ...(subfolders > 0 ? [counted(subfolders, 'subfolder')] : []),
    ...(notes > 0 ? [counted(notes, 'note')] : []),
  ];
  return (
    <ConfirmDialog
      title={`Move “${folder.name}” to Trash?`}
      onCancel={onCancel}
      onSubmit={onConfirm}
    >
      <p>
        {parts.length > 0 ? `It and its ${parts.join(' and ')} go to Trash. ` : ''}Restoring it from
        Trash, for {FOLDER_TRASH_DAYS} days, brings them back.
      </p>
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="tree.delete-folder.cancel"
          onClick={onCancel}
          autoFocus
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn danger-fill"
          data-ui="submit"
          data-event="tree.delete-folder.confirm"
        >
          Move to Trash
        </button>
      </div>
    </ConfirmDialog>
  );
}

/** A folder's subfolders, at any depth. */
function countSubfolders(folder: FolderNode): number {
  return folder.folders.reduce((sum, sub) => sum + 1 + countSubfolders(sub), 0);
}
