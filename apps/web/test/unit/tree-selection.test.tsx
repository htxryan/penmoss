// @vitest-environment happy-dom
/**
 * Unit tests for `useTreeSelection` (PEN-409): toggleSelected, selectRange,
 * pickRange across mixed folders and notes, activeId transitions, hidden-row
 * pruning when folders collapse, and context-menu targeting.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { FolderRow, NoteRow, Row } from '../../src/workspace/model';
import { useTreeSelection, type TreeSelection } from '../../src/workspace/tree-selection';

function folderRow(id: string, parentId: string | null = null): FolderRow {
  return {
    kind: 'folder',
    id,
    key: `folder:${id}`,
    name: id,
    level: parentId ? 2 : 1,
    parentId,
    setSize: 1,
    posInSet: 1,
    expanded: true,
    hasChildren: true,
    sortMode: 'manual',
  };
}

function noteRow(id: string, parentId: string | null = null): NoteRow {
  return {
    kind: 'note',
    id,
    key: `note:${id}`,
    title: id,
    untitled: false,
    level: parentId ? 2 : 1,
    parentId,
    setSize: 1,
    posInSet: 1,
  };
}

describe('useTreeSelection', () => {
  const f1 = folderRow('f1');
  const n1 = noteRow('n1', 'f1');
  const n2 = noteRow('n2', 'f1');
  const f2 = folderRow('f2');
  const n3 = noteRow('n3', 'f2');
  const allRows: readonly Row[] = [f1, n1, n2, f2, n3];

  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    if (root) {
      const toUnmount = root;
      act(() => toUnmount.unmount());
      root = null;
    }
    host?.remove();
    host = null;
  });

  function mount(initialRows: readonly Row[], initialActive: string | null) {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    let latest!: TreeSelection;
    function Harness({ rows, activeId }: { rows: readonly Row[]; activeId: string | null }) {
      latest = useTreeSelection(rows, activeId);
      return null;
    }
    const render = (rows: readonly Row[], activeId: string | null) => {
      act(() => root!.render(<Harness rows={rows} activeId={activeId} />));
    };
    render(initialRows, initialActive);
    return { get: () => latest, render };
  }

  it('toggles individual notes without silently including the active note', () => {
    const h = mount(allRows, 'n1');
    act(() => h.get().toggleSelected(n2));
    expect(h.get().selected).toEqual(['n2']);
    expect(h.get().anchor).toBe('n2');

    act(() => h.get().toggleSelected(n3));
    expect(h.get().selected).toEqual(['n2', 'n3']);

    act(() => h.get().toggleSelected(n2));
    expect(h.get().selected).toEqual(['n3']);
  });

  it('computes note ranges from anchor, falling back to activeId or setting anchor when null', () => {
    const h = mount(allRows, 'n1');
    act(() => h.get().selectRange(n3));
    expect(h.get().selected).toEqual(['n1', 'n2', 'n3']);

    // When both anchor and activeId are null, starts at target and records anchor.
    const h2 = mount(allRows, null);
    act(() => h2.get().selectRange(n2));
    expect(h2.get().selected).toEqual(['n2']);
    expect(h2.get().anchor).toBe('n2');
  });

  it('picks mixed folders and notes across a range and builds items menu target in tree order', () => {
    const h = mount(allRows, 'n1');
    act(() => h.get().pickRange(n3));
    expect(h.get().selected).toEqual(['n1', 'n2', 'n3']);
    expect(h.get().pickedFolders).toEqual(['f2']);

    // Right-clicking a picked row produces a combined `items` menu target in tree order.
    act(() => h.get().openMenu(f2, 100, 200));
    expect(h.get().menu).toEqual({
      x: 100,
      y: 200,
      rowKey: f2.key,
      target: {
        kind: 'items',
        items: [
          { kind: 'note', id: 'n1' },
          { kind: 'note', id: 'n2' },
          { kind: 'folder', id: 'f2' },
          { kind: 'note', id: 'n3' },
        ],
      },
    });

    // Right-clicking outside the picked set clears pickedFolders and targets the clicked folder.
    act(() => h.get().openMenu(f1, 10, 20));
    expect(h.get().pickedFolders).toEqual([]);
    expect(h.get().menu).toEqual({
      x: 10,
      y: 20,
      rowKey: f1.key,
      target: { kind: 'folder', id: 'f1' },
    });
  });

  it('resets multi-selection on external activeId change and prunes hidden rows on folder collapse', () => {
    const h = mount(allRows, 'n1');
    act(() => h.get().selectRange(n3));
    expect(h.get().selected).toEqual(['n1', 'n2', 'n3']);

    // Collapsing f1 hides n1 and n2 from visibleSelection.
    h.render([f1, f2, n3], 'n1');
    expect(h.get().selected).toEqual(['n3']);

    // Restoring rows brings full selection back; changing activeId resets selection to activeId.
    h.render(allRows, 'n1');
    expect(h.get().selected).toEqual(['n1', 'n2', 'n3']);
    h.render(allRows, 'n2');
    expect(h.get().selected).toEqual([]);
    expect(h.get().anchor).toBe('n2');
  });

  it('opens notes menu on multi-note selection vs narrowing when right-clicking outside', () => {
    const h = mount(allRows, 'n1');
    act(() => h.get().selectRange(n2));

    // Inside multi-selection: targets all selected notes.
    act(() => h.get().openMenu(n1, 5, 10));
    expect(h.get().menu?.target).toEqual({ kind: 'notes', ids: ['n1', 'n2'] });

    // Outside multi-selection: narrows selection to the right-clicked note.
    act(() => h.get().openMenu(n3, 15, 25));
    expect(h.get().selected).toEqual(['n3']);
    expect(h.get().anchor).toBe('n3');
    expect(h.get().menu?.target).toEqual({ kind: 'notes', ids: ['n3'] });
  });
});
