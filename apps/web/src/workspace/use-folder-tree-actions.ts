import { useCallback, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import type { KindManifest } from '@penmoss/plugins';
import type { FolderNode, WorkspaceTree } from '@penmoss/core/workspace';
import { counted } from '@penmoss/core/words';
import { oneLineTitle } from '@penmoss/editor/title';
import { setTitle } from '@penmoss/model/note';
import { WorkspaceError, type WorkspaceSnapshot } from '@penmoss/model/workspace';
import { useStartNewBase } from '../bases';
import { openOverlay } from '../commands';
import {
  tagNotes as runTagNotes,
  trashNotes as runTrashNotes,
  type NoteListEntry,
  type Notes,
} from '../notes';
import { REVEAL, navigate, notePath, openPath } from '../router';
import { revealNotebooks } from '../shell';
import type { GitSource } from '../sources';
import { closeTabsOfTrashed } from '../tabs';
import type { TagNotesTarget } from '../tags';
import { showToast, type ToastTone } from '../toasts';
import { trashAll } from '../trash';
import type { DragSession } from './drag-session';
import type { ClashChoice } from './FolderClashDialog';
import {
  ancestors,
  notesIn,
  rowKey,
  type FolderRow,
  type ItemRef,
  type MovePlan,
  type NoteRow,
  type Row,
} from './model';
import type { Workspace } from './service';
import { duplicateNote, itemsCount, transfer, type TransferResult } from './transfer';
import type { TreeSelection } from './tree-selection';
import { recordTreeOpen, type TreeSource } from './tree-usage';
import type { Transferring } from './TreeTransfer';
import type { TreeDialog } from './TreeDialogs';
import type { NewMenuState } from './TreeMenus';

const MESSAGE_MS = 6000;

export type FolderDraft =
  | { readonly mode: 'create'; readonly parentId: string | null }
  | { readonly mode: 'rename'; readonly id: string };

interface UseFolderTreeActionsOptions {
  readonly activeId: string | null;
  readonly current: string | null;
  readonly onCurrentFolderChange: (folderId: string | null) => void;
  readonly source: GitSource | null;
  readonly notes: Notes;
  readonly noteList: readonly NoteListEntry[];
  readonly workspace: Workspace;
  readonly snapshot: WorkspaceSnapshot;
  readonly tree: WorkspaceTree;
  readonly rows: readonly Row[];
  readonly setExpanded: (ids: readonly string[], open?: boolean) => void;
  readonly selection: TreeSelection;
  readonly cause: MutableRefObject<TreeSource>;
  readonly pendingFocus: MutableRefObject<string | null>;
  readonly focusRow: (key: string) => void;
  readonly freshTree: () => WorkspaceTree;
}

export function useFolderTreeActions({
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
}: UseFolderTreeActionsOptions) {
  const newBases = useStartNewBase();
  const [draft, setDraft] = useState<FolderDraft | null>(null);
  /** The note renamed in place, from its menu's Rename (T62 item 13). */
  const [renamingNote, setRenamingNote] = useState<string | null>(null);
  const [dialog, setDialog] = useState<TreeDialog | null>(null);
  /** Folder whose row + New menu is open. */
  const [newMenu, setNewMenu] = useState<NewMenuState | null>(null);
  const newMenuAnchor = useRef<HTMLButtonElement | null>(null);

  const { setSelection, setAnchor, setPicked, menu, setMenu } = selection;

  /** What a tree action did, as a toast at the bottom centre of the window (PEN-63). */
  const say = useCallback(
    (text: string, tone: ToastTone = 'done') =>
      showToast({ text, tone, testId: 'tree-message', ms: MESSAGE_MS }),
    [],
  );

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

  const askDelete = useCallback((folderId: string) => setDialog({ kind: 'delete', folderId }), []);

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
    recordTreeOpen(tree, row, cause.current === 'key' ? 'key' : 'click');
    onCurrentFolderChange(row.parentId);
    openPath(notePath(row.id), 'current', REVEAL);
  };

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
    openOverlay({ kind: 'move', noteIds: ids });
  };

  /** Closes the folder row's + New menu, returning focus to its row. */
  const closeNewMenu = () => {
    const id = newMenu?.folderId;
    setNewMenu(null);
    newMenuAnchor.current = null;
    if (id) focusRow(rowKey({ kind: 'folder', id }));
  };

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

  const newBaseIn = (id: string) => {
    setMenu(null);
    setNewMenu(null);
    newMenuAnchor.current = null;
    onCurrentFolderChange(id);
    setExpanded([id], true);
    newBases.start(source, notes, workspace, id);
  };

  const newItemIn = (id: string, pluginId: string, kind: KindManifest) => {
    setMenu(null);
    setNewMenu(null);
    newMenuAnchor.current = null;
    onCurrentFolderChange(id);
    setExpanded([id], true);
    openOverlay({ kind: 'newItem', ask: { source, folderId: id, pluginId, kind } });
  };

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

  /** To Trash, with Undo (A524, A1980): the open note closes first, as its own Move to Trash does. */
  const trashNotes = (ids: readonly string[]) => {
    const moved = ids.map((id) => ({ id, title: titleOf(id) }));
    setMenu(null);
    setSelection([]);
    void runTrashNotes(notes, moved, { activeId });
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

  const tagNotes = (mode: 'add' | 'remove', ids: readonly string[], folder: FolderNode | null) => {
    setMenu(null);
    setDialog({
      kind: 'tag',
      target: {
        mode,
        ids,
        folder: folder !== null,
        name: folder !== null ? folder.name : ids.length === 1 ? titleOf(ids[0]!) : null,
      },
    });
  };

  /** Adds or removes `tag` on each note that needs it; says how many changed (A1980). */
  const applyTag = async (target: TagNotesTarget, tag: string) => {
    const tagsOf = (id: string) => noteList.find((entry) => entry.id === id)?.tags ?? [];
    setDialog(null);
    setSelection([]);
    await runTagNotes(notes, target.mode, target.ids, tag, tagsOf, {
      testId: 'tree-message',
      ms: MESSAGE_MS,
    });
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
    setDialog({ kind: 'transfer', job: { items, mode, rowKey: key } });
  };

  /** Shared execution for Move/Copy to Notebook… and cross-notebook drag-and-drop. */
  const executeTransfer = (options: {
    readonly from: { readonly notes: Notes; readonly workspace: Workspace };
    readonly to: { readonly notes: Notes; readonly workspace: Workspace };
    readonly sourceTree: WorkspaceTree;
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
        const copy = leaving ? result.copies.get(activeId) : undefined;
        if (copy) navigate(notePath(copy));
      },
      (error: unknown) => {
        say(error instanceof Error ? `${error.message}.` : 'Could not finish that.', 'error');
      },
    );
  };

  const runTransfer = (
    job: Transferring,
    target: GitSource,
    folderId: string | null,
    tags: boolean,
  ) => {
    setDialog(null);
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

  const resolveClash = (choice: ClashChoice) => {
    if (dialog?.kind !== 'clash') return;
    const { plan, existing } = dialog;
    setDialog(null);
    const moving = tree.byId.get(plan.item.id);
    try {
      if (choice.kind === 'merge') {
        workspace.mergeFolder(plan.item.id, existing.id);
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

  return {
    guidedNewBase: newBases.guided,
    draft,
    setDraft,
    renamingNote,
    setRenamingNote,
    dialog,
    setDialog,
    newMenu,
    newMenuAnchor,
    say,
    run,
    startCreate,
    askDelete,
    commitDraft,
    cancelDraft,
    commitNoteRename,
    cancelNoteRename,
    openNote,
    titleOf,
    closeMenu,
    moveSelected,
    closeNewMenu,
    newNoteIn,
    rowNewMenu,
    newBaseIn,
    newItemIn,
    newFolderIn,
    folderOfNote,
    trashNotes,
    trashFolder,
    tagNotes,
    applyTag,
    duplicate,
    askTransfer,
    runTransfer,
    activateFolder,
    handleCrossNotebookDrop,
    resolveClash,
  };
}
