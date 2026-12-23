// @vitest-environment happy-dom
/**
 * Integration tests for the unified note-actions service (`apps/web/src/notes/note-actions.ts`,
 * A1980) against real in-memory `Notes` and `Workspace` instances.
 */
import { WorkspaceError } from '@penmoss/model/workspace';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { moveNotes, sendToTrash, tagNotes, trashNotes } from '../../src/notes/note-actions';
import { toasts } from '../../src/toasts/toasts';
import { trashedNote } from '../../src/trash/trashed';
import { movedItems, undoMove } from '../../src/workspace/moved';
import { oneSource, type OneSource } from './support/one-source';

const active: OneSource[] = [];

async function setup() {
  const one = await oneSource();
  active.push(one);
  await Promise.all([one.source.notes.start(), one.source.workspace.start()]);
  return one.source;
}

const lastToast = () => {
  const shown = toasts.shown().filter((entry) => entry.kind === 'text' && !entry.leaving);
  const last = shown.at(-1);
  return last?.kind === 'text' ? last : null;
};

const clearToasts = () => {
  for (const entry of toasts.all()) toasts.dismiss(entry.id);
};

afterEach(() => {
  for (const one of active.splice(0)) one.stop();
  trashedNote.set(null);
  movedItems.set(null);
  clearToasts();
  vi.restoreAllMocks();
});

describe('note-actions (A1980)', () => {
  it('trashNotes moves notes to Trash via trashAll, posts Undo, and calls onBefore/onAfter', async () => {
    const { notes, workspace } = await setup();
    const idA = notes.create(new Date(), { title: 'Alpha' });
    const idB = notes.create(new Date(), { title: 'Beta' });
    workspace.registerNote(idA, null);
    workspace.registerNote(idB, null);
    await Promise.all([notes.settled(idA), notes.settled(idB)]);

    const order: string[] = [];
    const done = trashNotes(
      notes,
      [
        { id: idA, title: 'Alpha' },
        { id: idB, title: 'Beta' },
      ],
      {
        onBefore: () => order.push('before'),
        onAfter: () => order.push('after'),
      },
    );
    expect(order).toEqual(['before', 'after']);
    const pending = trashedNote.get();
    expect(pending?.notes.map((n) => n.id)).toEqual([idA, idB]);
    expect(pending?.from).toBe(notes);

    const trashed = await done;
    expect(trashed).toEqual([idA, idB]);
    expect(notes.list().map((entry) => entry.id)).toEqual([]);
    const trash = await notes.trash();
    expect(trash.map((entry) => entry.id).sort()).toEqual([idA, idB].sort());

    // Undo path restores both notes cleanly.
    await Promise.all(trashed.map((id) => notes.restoreFromTrash(id)));
    expect(
      notes
        .list()
        .map((entry) => entry.id)
        .sort(),
    ).toEqual([idA, idB].sort());
  });

  it('sendToTrash leaves for Home or where it is told, and says which notes went', async () => {
    const { notes, workspace } = await setup();
    const [idA, idB] = ['Alpha', 'Beta'].map((title) => {
      const id = notes.create(new Date(), { title });
      workspace.registerNote(id, null);
      return id;
    }) as [string, string];
    await Promise.all([notes.settled(idA), notes.settled(idB)]);

    // Trashed from a list while another note shows: that note stays.
    window.history.replaceState(null, '', '/notes/other');
    const realDelete = notes.deleteNote.bind(notes);
    vi.spyOn(notes, 'deleteNote').mockImplementation((id) =>
      id === idB ? Promise.reject(new Error('disk full')) : realDelete(id),
    );
    expect(await sendToTrash(notes, [idA, idB], { activeId: 'other' })).toEqual([idA]);
    expect(window.location.pathname).toBe('/notes/other');
    // No Undo toast of its own: a folder's trash and a merge say it their way.
    expect(trashedNote.get()).toBeNull();

    await sendToTrash(notes, [idB], { activeId: idB });
    expect(window.location.pathname).toBe('/');
    await sendToTrash(notes, [idB], { goTo: '/notes/merged' });
    expect(window.location.pathname).toBe('/notes/merged');
  });

  it('tagNotes adds and removes tags with consistent toast copy and continues past failures', async () => {
    const { notes } = await setup();
    const idA = notes.create(new Date(), { title: 'One' });
    const idB = notes.create(new Date(), { title: 'Two' });
    await Promise.all([notes.settled(idA), notes.settled(idB)]);

    const tagsOf = (id: string) => notes.entry(id)?.tags ?? [];

    const added = await tagNotes(notes, 'add', [idA, idB], 'project', tagsOf);
    expect(added).toEqual({
      asked: 2,
      changed: 2,
      failed: 0,
      text: 'Added #project to 2 notes.',
      ok: true,
    });
    expect(lastToast()).toMatchObject({
      text: 'Added #project to 2 notes.',
      tone: 'done',
      testId: 'tree-message',
    });
    await Promise.all([notes.settled(idA), notes.settled(idB)]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(tagsOf(idA)).toContain('project');
    expect(tagsOf(idB)).toContain('project');

    // Partial failure on remove: idB fails while idA still succeeds.
    const realEdit = notes.editNote.bind(notes);
    vi.spyOn(notes, 'editNote').mockImplementation((id, change) => {
      if (id === idB) return Promise.reject(new Error('disk full'));
      return realEdit(id, change);
    });

    const partial = await tagNotes(notes, 'remove', [idA, idB], 'project', tagsOf);
    expect(partial).toEqual({
      asked: 2,
      changed: 1,
      failed: 1,
      text: 'Removed #project from 1 of 2 notes; 1 failed.',
      ok: false,
    });
    expect(lastToast()).toMatchObject({
      text: 'Removed #project from 1 of 2 notes; 1 failed.',
      tone: 'error',
      testId: 'tree-message',
    });
    await Promise.all([notes.settled(idA), notes.settled(idB)]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(tagsOf(idA)).not.toContain('project');
    expect(tagsOf(idB)).toContain('project');
  });

  it('moveNotes moves single/multi notes, reports noop, continues past WorkspaceError, and respects silentSuccess', async () => {
    const { notes, workspace } = await setup();
    const shelf = workspace.createFolder('Shelf', null);
    const idA = notes.create(new Date(), { title: 'First' });
    const idB = notes.create(new Date(), { title: 'Second' });
    workspace.registerNote(idA, null);
    workspace.registerNote(idB, null);
    await Promise.all([notes.settled(idA), notes.settled(idB)]);

    // Single move
    const single = moveNotes(workspace, notes.list(), [idA], shelf);
    expect(single).toMatchObject({
      asked: 1,
      moved: 1,
      refused: 0,
      text: 'Moved to Shelf',
      ok: true,
    });
    // Its toast offers Undo, as a drag's does.
    expect(lastToast()).toBeNull();
    const offered = movedItems.get()!;
    expect(offered).toMatchObject({ folder: 'Shelf', places: [{ name: 'First', parentId: null }] });
    expect(undoMove(offered)).toBeNull();
    expect(workspace.folderOfNote(idA)).toBeNull();
    moveNotes(workspace, notes.list(), [idA], shelf);
    expect(workspace.folderOfNote(idA)).toBe(shelf);

    // Already in Shelf -> error toast via moveSummary
    const already = moveNotes(workspace, notes.list(), [idA], shelf);
    expect(already).toMatchObject({
      asked: 1,
      moved: 0,
      refused: 0,
      text: 'Already in Shelf',
      ok: false,
    });
    expect(lastToast()).toMatchObject({
      text: 'Already in Shelf',
      tone: 'error',
      testId: 'move-status',
    });

    // silentSuccess suppresses clean drag-and-drop toast
    clearToasts();
    movedItems.set(null);
    const quiet = moveNotes(workspace, notes.list(), [idB], shelf, { silentSuccess: true });
    expect(quiet).toMatchObject({ moved: 1, refused: 0, ok: true });
    expect(lastToast()).toBeNull();
    expect(movedItems.get()).toBeNull();

    // Partial WorkspaceError: continues past failing first note and moves the second back to the top level
    const realApply = workspace.apply.bind(workspace);
    let calls = 0;
    vi.spyOn(workspace, 'apply').mockImplementation((plan) => {
      calls++;
      if (calls === 1) throw new WorkspaceError('Folder is gone');
      return realApply(plan);
    });
    const partial = moveNotes(workspace, notes.list(), [idA, idB], null);
    expect(partial).toMatchObject({
      asked: 2,
      moved: 1,
      refused: 1,
      text: 'Moved 1 of 2 notes to the top level; 1 could not move: Folder is gone',
      ok: false,
    });
    expect(lastToast()).toMatchObject({
      text: 'Moved 1 of 2 notes to the top level; 1 could not move: Folder is gone',
      tone: 'error',
      testId: 'move-status',
    });
  });
});
