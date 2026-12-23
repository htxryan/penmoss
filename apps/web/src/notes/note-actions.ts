/**
 * One note-actions service (A1980): trashing, tagging and moving notes work identically from the
 * sidebar tree, Bases bulk bar, Board drag, open notes/bases/items, and the command palette.
 */
import { tagNotesOutcomeText } from '@penmoss/core/tags';
import { changeTagInDoc, setFrontmatterTag } from '@penmoss/model/tags';
import { navigate } from '../router';
import { closeTabsOfTrashed } from '../tabs';
import { showToast } from '../toasts';
import { trashAll, trashedNote } from '../trash';
import {
  applyMovePlan,
  folderChoices,
  folderTreeOf,
  moveSummary,
  offerMoveUndo,
  placesOf,
  planMoveTo,
  type Workspace,
} from '../workspace';
import type { NoteListEntry } from './list';
import type { Notes } from './service';

const ACTION_TOAST_MS = 3000;

export interface TrashNoteItem {
  readonly id: string;
  readonly title: string;
}

/**
 * Sends notes to Trash and leaves them: their tabs close, or, in a window with no tabs, the item
 * shown gives way to Home when it was one of them. Resolves to the notes that reached Trash.
 * Every way to trash a note goes through it: a list's, a folder's, a merge's.
 */
export function sendToTrash(
  notes: Notes,
  ids: readonly string[],
  options: {
    /** The item shown, when trashing from a list; omitted when trashing the open item itself. */
    readonly activeId?: string | null;
    /** Replaces closing tabs and going Home (e.g. a note window closing itself). */
    readonly onAfter?: () => void;
    /** Where to go once their tabs are closed, whatever was shown (a merge: the other note). */
    readonly goTo?: string;
  } = {},
): Promise<string[]> {
  const done = trashAll(ids, (id) => notes.deleteNote(id));
  if (options.onAfter) {
    options.onAfter();
    return done;
  }
  const closed = closeTabsOfTrashed(ids);
  const shown =
    options.activeId === undefined || (options.activeId !== null && ids.includes(options.activeId));
  if (options.goTo !== undefined) navigate(options.goTo);
  else if (!closed && shown) navigate('/');
  return done;
}

/** Moves one or more notes to Trash with the Undo toast (A524, A1980). */
export function trashNotes(
  notes: Notes,
  items: readonly TrashNoteItem[],
  options: {
    /** Currently shown item id, when trashing from a list; omitted when trashing the open item itself. */
    readonly activeId?: string | null;
    /** Runs before deletion starts (e.g. releasing a kept editor). */
    readonly onBefore?: () => void;
    /** Replaces the default tab-close / navigate('/') exit (e.g. a note window closing itself). */
    readonly onAfter?: () => void;
  } = {},
): Promise<readonly string[]> {
  options.onBefore?.();
  const done = sendToTrash(
    notes,
    items.map((item) => item.id),
    options,
  );
  trashedNote.set({ notes: items, done, from: notes });
  return done;
}

export interface TagNotesOutcome {
  readonly asked: number;
  readonly changed: number;
  readonly failed: number;
  readonly text: string;
  readonly ok: boolean;
}

/**
 * Adds or removes `tag` on every note in `ids` that needs the change (A1980). Continues past
 * per-note failures via `Promise.allSettled` and reports one consistent toast message.
 */
export async function tagNotes(
  notes: Notes,
  mode: 'add' | 'remove',
  ids: readonly string[],
  tag: string,
  tagsOf: (id: string) => readonly string[],
  options: {
    readonly testId?: string;
    readonly ms?: number;
  } = {},
): Promise<TagNotesOutcome> {
  const changing = ids.filter((id) => tagsOf(id).includes(tag) !== (mode === 'add'));
  const settled = await Promise.allSettled(
    changing.map((id) =>
      notes.editNote(id, (doc) => {
        if (mode === 'add') setFrontmatterTag(doc, tag, true);
        else changeTagInDoc(doc, { from: tag, to: null, nested: false });
      }),
    ),
  );
  let changed = 0;
  let failed = 0;
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') changed++;
    else failed++;
  }
  const text = tagNotesOutcomeText(mode, tag, changing.length, changed, failed);
  const ok = failed === 0;
  showToast({
    text,
    tone: ok ? 'done' : 'error',
    testId: options.testId ?? 'tree-message',
    ms: options.ms ?? ACTION_TOAST_MS,
  });
  return { asked: changing.length, changed, failed, text, ok };
}

export interface MoveNotesOutcome {
  readonly asked: number;
  readonly moved: number;
  readonly refused: number;
  readonly problem: string | null;
  readonly where: string;
  readonly text: string;
  readonly ok: boolean;
}

/**
 * Moves one or more notes to `folderId` (null = top level) sequentially, keeping order and
 * continuing past per-note refusals or `WorkspaceError`s (A570, A1980). When all went, the toast
 * offers Undo, as a drag's does (A2011).
 */
export function moveNotes(
  workspace: Workspace,
  list: readonly NoteListEntry[],
  ids: readonly string[],
  folderId: string | null,
  options: {
    /** Destination label if already resolved from a picker; otherwise computed from the tree. */
    readonly where?: string;
    /** Omit the toast when every note succeeded or was already there (direct drag-and-drop). */
    readonly silentSuccess?: boolean;
    readonly testId?: string;
    readonly ms?: number;
  } = {},
): MoveNotesOutcome {
  const initialTree = folderTreeOf(workspace.getState().snapshot, list).tree;
  const where =
    options.where ??
    folderChoices(initialTree).find((choice) => choice.id !== null && choice.id === folderId)
      ?.path ??
    'the top level';
  const before = placesOf(
    initialTree,
    ids.map((id) => ({ kind: 'note', id })),
  );
  let moved = 0;
  let refused = 0;
  let problem: string | null = null;
  for (const noteId of ids) {
    // Re-read the tree after each move so multiple notes preserve their relative order.
    const plan = planMoveTo(
      folderTreeOf(workspace.getState().snapshot, list).tree,
      noteId,
      folderId,
    );
    const applied = applyMovePlan(workspace, plan);
    if (applied.type === 'moved') moved++;
    if (applied.type !== 'refused') continue;
    problem ??= applied.reason;
    refused++;
  }
  const summary = moveSummary({ asked: ids.length, moved, refused, problem, where });
  const quiet = options.silentSuccess === true && refused === 0;
  const undoable =
    summary.ok &&
    !quiet &&
    offerMoveUndo(workspace, before, folderTreeOf(workspace.getState().snapshot, list).tree);
  if (!quiet && !undoable) {
    showToast({
      text: summary.text,
      tone: summary.ok ? 'done' : 'error',
      testId: options.testId ?? 'move-status',
      ms: options.ms ?? ACTION_TOAST_MS,
    });
  }
  return { asked: ids.length, moved, refused, problem, where, ...summary };
}
