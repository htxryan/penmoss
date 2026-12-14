import { buildTree } from '@penmoss/core/workspace';
import {
  createFolder,
  readWorkspace,
  registerNote,
  setSortMode,
  setTogether,
} from '@penmoss/model/workspace';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import { describe, expect, it, vi } from 'vitest';
import type { NoteListEntry } from '../../src/notes/list';
import { draggedNoteIds, NOTE_DRAG_TYPE, NOTES_DRAG_TYPE } from '../../src/notes/note-drag';
import {
  endDragSession,
  getDragSession,
  startDragSession,
  subscribeDragSession,
} from '../../src/workspace/drag-session';
import {
  itemsInTreeOrder,
  mergeRegistry,
  notesInTreeOrder,
  rowKey,
  visibleRows,
  type ItemRef,
} from '../../src/workspace/model';
import {
  batchDropOrder,
  computeDragSelection,
  hintForTarget,
  resolveDropTarget,
  validateSameNotebookDrop,
} from '../../src/workspace/tree-drop';

type Doc = ReturnType<typeof createYjs14Replica>['doc'];

const listed = (id: string, title = id, updatedAt = 0): NoteListEntry => ({
  id,
  title,
  excerpt: '',
  updatedAt,
  unsynced: false,
  tags: [],
});

function fixture() {
  const doc = createYjs14Replica().doc;
  createFolder(doc, { id: 'projects', name: 'Projects', parentId: null });
  createFolder(doc, { id: 'reading', name: 'Reading', parentId: null });
  createFolder(doc, { id: 'work', name: 'Work', parentId: 'projects' });
  createFolder(doc, { id: 'deep', name: 'Deep', parentId: 'work' });
  registerNote(doc, { id: 'n1', folderId: 'projects' });
  registerNote(doc, { id: 'n2', folderId: 'projects' });
  registerNote(doc, { id: 'n3', folderId: 'deep' });
  registerNote(doc, { id: 'n4', folderId: null });
  registerNote(doc, { id: 'n5', folderId: null });
  const list = [
    listed('n1', 'Alpha'),
    listed('n2', 'Bravo'),
    listed('n3', 'Deep Note'),
    listed('n4', 'Root A'),
    listed('n5', 'Root B'),
  ];
  return { doc, list };
}

function treeOf(doc: Doc, list: readonly NoteListEntry[]) {
  const snapshot = readWorkspace(doc);
  return buildTree(
    snapshot.folders,
    mergeRegistry(snapshot, list).entries,
    snapshot.rootSortMode,
    snapshot.rootTogether === true,
  );
}

describe('resolveDropTarget', () => {
  it('forces inside across 100% of a folder whose parent is non-Manual (for notes and folders alike)', () => {
    const { doc, list } = fixture();
    setSortMode(doc, null, 'alpha');
    const tree = treeOf(doc, list);
    expect(
      resolveDropTarget(tree, { kind: 'folder', id: 'projects', zone: 'before' }, false),
    ).toEqual({
      kind: 'folder',
      id: 'projects',
      zone: 'inside',
    });
    expect(
      resolveDropTarget(tree, { kind: 'folder', id: 'projects', zone: 'after' }, false),
    ).toEqual({
      kind: 'folder',
      id: 'projects',
      zone: 'inside',
    });
  });

  it('resolves hovering a note inside a non-Manual folder to inside its parent folder', () => {
    const { doc, list } = fixture();
    setSortMode(doc, 'projects', 'alpha');
    const tree = treeOf(doc, list);
    expect(resolveDropTarget(tree, { kind: 'note', id: 'n1', zone: 'before' }, false)).toEqual({
      kind: 'folder',
      id: 'projects',
      zone: 'inside',
    });
    expect(resolveDropTarget(tree, { kind: 'note', id: 'n2', zone: 'after' }, false)).toEqual({
      kind: 'folder',
      id: 'projects',
      zone: 'inside',
    });
  });

  it('resolves hovering a note at a non-Manual root to root', () => {
    const { doc, list } = fixture();
    setSortMode(doc, null, 'modified');
    const tree = treeOf(doc, list);
    expect(resolveDropTarget(tree, { kind: 'note', id: 'n4', zone: 'before' }, false)).toEqual({
      kind: 'root',
    });
  });

  it('preserves before/after/inside in Manual folders', () => {
    const { doc, list } = fixture();
    const tree = treeOf(doc, list);
    expect(
      resolveDropTarget(tree, { kind: 'folder', id: 'projects', zone: 'before' }, false),
    ).toEqual({
      kind: 'folder',
      id: 'projects',
      zone: 'before',
    });
    expect(resolveDropTarget(tree, { kind: 'note', id: 'n1', zone: 'after' }, false)).toEqual({
      kind: 'note',
      id: 'n1',
      zone: 'after',
    });
  });

  it('always resolves cross-notebook drops to inside a folder or root', () => {
    const { doc, list } = fixture();
    const tree = treeOf(doc, list);
    expect(
      resolveDropTarget(tree, { kind: 'folder', id: 'projects', zone: 'before' }, true),
    ).toEqual({
      kind: 'folder',
      id: 'projects',
      zone: 'inside',
    });
    expect(resolveDropTarget(tree, { kind: 'note', id: 'n1', zone: 'before' }, true)).toEqual({
      kind: 'folder',
      id: 'projects',
      zone: 'inside',
    });
    expect(resolveDropTarget(tree, { kind: 'note', id: 'n4', zone: 'after' }, true)).toEqual({
      kind: 'root',
    });
  });
});

describe('validateSameNotebookDrop', () => {
  it('rejects dragging a folder onto itself or any descendant folder or note', () => {
    const { doc, list } = fixture();
    const tree = treeOf(doc, list);
    const items: ItemRef[] = [{ kind: 'folder', id: 'projects' }];
    const keys = new Set(['folder:projects']);

    expect(
      validateSameNotebookDrop(
        tree,
        items,
        { kind: 'folder', id: 'projects', zone: 'inside' },
        keys,
      ),
    ).toEqual({ valid: false, reason: 'noop' });
    expect(
      validateSameNotebookDrop(tree, items, { kind: 'folder', id: 'work', zone: 'inside' }, keys),
    ).toEqual({ valid: false, reason: 'cycle' });
    expect(
      validateSameNotebookDrop(tree, items, { kind: 'folder', id: 'deep', zone: 'after' }, keys),
    ).toEqual({ valid: false, reason: 'cycle' });
    expect(
      validateSameNotebookDrop(tree, items, { kind: 'note', id: 'n3', zone: 'before' }, keys),
    ).toEqual({ valid: false, reason: 'cycle' });
  });

  it('rejects dropping a multi-selection onto one of the currently-dragged rows (no scrambling)', () => {
    const { doc, list } = fixture();
    const tree = treeOf(doc, list);
    const items: ItemRef[] = [
      { kind: 'note', id: 'n1' },
      { kind: 'note', id: 'n2' },
    ];
    const keys = new Set(['note:n1', 'note:n2']);

    expect(
      validateSameNotebookDrop(tree, items, { kind: 'note', id: 'n1', zone: 'after' }, keys),
    ).toEqual({ valid: false, reason: 'noop' });
    expect(
      validateSameNotebookDrop(tree, items, { kind: 'note', id: 'n2', zone: 'before' }, keys),
    ).toEqual({ valid: false, reason: 'noop' });
  });

  it('rejects dropping a mixed folder+note selection into a descendant of any dragged folder', () => {
    const { doc, list } = fixture();
    const tree = treeOf(doc, list);
    const items: ItemRef[] = [
      { kind: 'folder', id: 'projects' },
      { kind: 'note', id: 'n4' },
    ];
    const keys = new Set(['folder:projects', 'note:n4']);

    expect(
      validateSameNotebookDrop(tree, items, { kind: 'folder', id: 'deep', zone: 'inside' }, keys),
    ).toEqual({ valid: false, reason: 'cycle' });
    expect(
      validateSameNotebookDrop(
        tree,
        items,
        { kind: 'folder', id: 'reading', zone: 'inside' },
        keys,
      ),
    ).toEqual({ valid: true });
  });

  it('treats dropping a note onto its own non-Manual parent as a no-op, while accepting notes from elsewhere', () => {
    const { doc, list } = fixture();
    setSortMode(doc, 'projects', 'alpha');
    const tree = treeOf(doc, list);
    const target = resolveDropTarget(tree, { kind: 'note', id: 'n2', zone: 'before' }, false)!;
    expect(target).toEqual({ kind: 'folder', id: 'projects', zone: 'inside' });

    expect(
      validateSameNotebookDrop(tree, [{ kind: 'note', id: 'n1' }], target, new Set(['note:n1'])),
    ).toEqual({ valid: false, reason: 'noop' });
    expect(
      validateSameNotebookDrop(tree, [{ kind: 'note', id: 'n4' }], target, new Set(['note:n4'])),
    ).toEqual({ valid: true });
  });
});

describe('computeDragSelection & tree ordering', () => {
  it('deduplicates redundant descendants when a folder and its children are selected together', () => {
    const { doc, list } = fixture();
    const tree = treeOf(doc, list);
    const rows = visibleRows(tree, new Set(['projects', 'work', 'deep']));
    const projectsRow = rows.find((row) => row.key === 'folder:projects')!;

    const result = computeDragSelection(
      tree,
      projectsRow,
      ['n1', 'n3', 'n4'],
      ['projects', 'work', 'deep'],
    );
    expect(result.multi).toBe(true);
    // work, deep, n1, and n3 are inside projects, so only projects + n4 move.
    expect(result.items).toEqual([
      { kind: 'folder', id: 'projects' },
      { kind: 'note', id: 'n4' },
    ]);
    // All selected rows dim visually.
    expect(result.draggingKeys).toEqual(
      new Set(['folder:projects', 'folder:work', 'folder:deep', 'note:n1', 'note:n3', 'note:n4']),
    );
  });

  it('respects together: true in notesInTreeOrder and itemsInTreeOrder', () => {
    const doc = createYjs14Replica().doc;
    // Place n4 BEFORE projects by assigning earlier position and setting together: true at root.
    registerNote(doc, { id: 'n4', folderId: null, position: 'a0' });
    createFolder(doc, { id: 'projects', name: 'Projects', parentId: null, position: 'a1' });
    registerNote(doc, { id: 'n1', folderId: 'projects', position: 'a0' });
    registerNote(doc, { id: 'n5', folderId: null, position: 'a2' });
    setTogether(doc, null);

    const list = [listed('n1', 'Inside'), listed('n4', 'First'), listed('n5', 'Last')];
    const tree = treeOf(doc, list);
    expect(notesInTreeOrder(tree, ['n5', 'n1', 'n4'])).toEqual(['n4', 'n1', 'n5']);
    expect(
      itemsInTreeOrder(tree, [
        { kind: 'note', id: 'n5' },
        { kind: 'folder', id: 'projects' },
        { kind: 'note', id: 'n1' },
        { kind: 'note', id: 'n4' },
      ]),
    ).toEqual([
      { kind: 'note', id: 'n4' },
      { kind: 'folder', id: 'projects' },
      { kind: 'note', id: 'n5' },
    ]);
  });

  it('reverses batch application order only for after-drops', () => {
    const items: ItemRef[] = [
      { kind: 'note', id: 'a' },
      { kind: 'note', id: 'b' },
    ];
    expect(batchDropOrder(items, { kind: 'note', id: 'c', zone: 'after' })).toEqual([
      { kind: 'note', id: 'b' },
      { kind: 'note', id: 'a' },
    ]);
    expect(batchDropOrder(items, { kind: 'note', id: 'c', zone: 'before' })).toEqual(items);
    expect(batchDropOrder(items, { kind: 'folder', id: 'f', zone: 'inside' })).toEqual(items);
    expect(batchDropOrder(items, { kind: 'root' })).toEqual(items);
  });

  it('builds drop hints for rows and root', () => {
    expect(hintForTarget({ kind: 'root' })).toBe('root');
    expect(hintForTarget({ kind: 'folder', id: 'f1', zone: 'inside' })).toEqual({
      key: rowKey({ kind: 'folder', id: 'f1' }),
      zone: 'inside',
    });
  });
});

describe('draggedNoteIds (Quick Access multi-note payload)', () => {
  const transferWith = (data: Record<string, string>) =>
    ({
      getData: (type: string) => data[type] ?? '',
    }) as unknown as DataTransfer;

  it('reads multi-note payloads in order and stays backward-compatible with single notes', () => {
    expect(
      draggedNoteIds(
        transferWith({
          [NOTE_DRAG_TYPE]: 'a',
          [NOTES_DRAG_TYPE]: JSON.stringify(['a', 'b', 'c']),
        }),
      ),
    ).toEqual(['a', 'b', 'c']);
    expect(draggedNoteIds(transferWith({ [NOTE_DRAG_TYPE]: 'solo' }))).toEqual(['solo']);
    expect(
      draggedNoteIds(
        transferWith({ [NOTE_DRAG_TYPE]: 'fallback', [NOTES_DRAG_TYPE]: '{bad json' }),
      ),
    ).toEqual(['fallback']);
    expect(draggedNoteIds(transferWith({}))).toEqual([]);
  });
});

describe('drag-session', () => {
  it('tracks and notifies subscribers on start and end', () => {
    const listener = vi.fn();
    const unsub = subscribeDragSession(listener);
    expect(getDragSession()).toBeNull();
    startDragSession({
      sourceId: 'nb-1',
      source: {} as never,
      tree: {} as never,
      items: [{ kind: 'note', id: 'n1' }],
      draggingKeys: new Set(['note:n1']),
      primary: { kind: 'note', id: 'n1' },
      clearSelection: () => undefined,
    });
    expect(getDragSession()?.sourceId).toBe('nb-1');
    expect(listener).toHaveBeenCalledTimes(1);
    endDragSession();
    expect(getDragSession()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(2);
    // Repeated end is a no-op.
    endDragSession();
    expect(listener).toHaveBeenCalledTimes(2);
    unsub();
  });
});
