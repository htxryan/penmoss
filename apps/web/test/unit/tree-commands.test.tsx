// @vitest-environment happy-dom
/**
 * Unit tests for `useTreeCommands` (PEN-409): active vs yielding tree ownership
 * for folder creation/top-level/sort commands, and DOM focus gating (inside treeRef,
 * outside <input>, folder-only rename/delete) for row commands.
 */
import { buildTree } from '@penmoss/core/workspace';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommandCenter, memoryBindings } from '../../src/commands/center';
import { COMMANDS } from '../../src/commands/definitions';
import { CommandsContext } from '../../src/commands/hooks';
import type { FolderRow, NoteRow, Row } from '../../src/workspace/model';
import type { Workspace } from '../../src/workspace/service';
import { useTreeCommands } from '../../src/workspace/tree-commands';

function folderRow(id: string): FolderRow {
  return {
    kind: 'folder',
    id,
    key: `folder:${id}`,
    name: id,
    level: 1,
    parentId: null,
    setSize: 1,
    posInSet: 1,
    expanded: true,
    hasChildren: true,
    sortMode: 'manual',
  };
}

function noteRow(id: string): NoteRow {
  return {
    kind: 'note',
    id,
    key: `note:${id}`,
    title: id,
    untitled: false,
    level: 1,
    parentId: null,
    setSize: 2,
    posInSet: 1,
  };
}

describe('useTreeCommands', () => {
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

  function setup(active: boolean) {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);

    const center = new CommandCenter(COMMANDS, memoryBindings());
    const f1 = folderRow('f1');
    const n1 = noteRow('n1');
    const n2 = noteRow('n2');
    const rows: readonly Row[] = [f1, n1, n2];
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const tree = buildTree(
      [{ id: 'f1', name: 'F1', parentId: null, position: 'a0', sortMode: 'manual' }],
      [
        { id: 'n1', folderId: null, position: 'a0', title: 'N1', updatedAt: 1 },
        { id: 'n2', folderId: null, position: 'a1', title: 'N2', updatedAt: 2 },
      ],
      'manual',
    );
    const setSortMode = vi.fn();
    const workspace = { setSortMode } as unknown as Workspace;
    const run = vi.fn(() => true);
    const focusRow = vi.fn();
    const startCreate = vi.fn();
    const onCurrentFolderChange = vi.fn();
    const startRename = vi.fn();
    const askDelete = vi.fn();

    function TreeHarness() {
      const treeRef = useRef<HTMLDivElement>(null);
      useTreeCommands({
        active,
        tree,
        treeRef,
        rowOf: (el) => (el?.dataset.key ? byKey.get(el.dataset.key) : undefined),
        run,
        focusRow,
        current: 'f1',
        workspace,
        startCreate,
        onCurrentFolderChange,
        startRename,
        askDelete,
      });
      return (
        <div>
          <div ref={treeRef}>
            <div data-key={f1.key} tabIndex={0}>
              <input data-testid="rename-input" />
            </div>
            <div data-key={n1.key} tabIndex={0} />
            <div data-key={n2.key} tabIndex={0} />
          </div>
          <button data-testid="outside" type="button">
            Outside
          </button>
        </div>
      );
    }

    act(() =>
      root!.render(
        <CommandsContext.Provider value={center}>
          <TreeHarness />
        </CommandsContext.Provider>,
      ),
    );

    return {
      center,
      host,
      f1,
      n1,
      n2,
      setSortMode,
      run,
      focusRow,
      startCreate,
      onCurrentFolderChange,
      startRename,
      askDelete,
    };
  }

  it('handles folder.new, folder.topLevel, and sort commands when active and yields when inactive', () => {
    const on = setup(true);
    expect(on.center.run('folder.new')).toBe(true);
    expect(on.startCreate).toHaveBeenCalledTimes(1);

    expect(on.center.run('folder.topLevel')).toBe(true);
    expect(on.onCurrentFolderChange).toHaveBeenCalledWith(null);

    expect(on.center.run('folder.sortManual')).toBe(true);
    expect(on.center.run('folder.sortAlpha')).toBe(true);
    expect(on.center.run('folder.sortModified')).toBe(true);
    expect(on.setSortMode.mock.calls).toEqual([
      ['f1', 'manual'],
      ['f1', 'alpha'],
      ['f1', 'modified'],
    ]);

    act(() => root!.unmount());
    root = null;
    host?.remove();

    const off = setup(false);
    expect(off.center.run('folder.new')).toBe(false);
    expect(off.center.run('folder.topLevel')).toBe(false);
    expect(off.center.run('folder.sortAlpha')).toBe(false);
    expect(off.startCreate).not.toHaveBeenCalled();
    expect(off.setSortMode).not.toHaveBeenCalled();
  });

  it('gates moveUp/moveDown and folder-only rename/delete on focused tree row outside <input>', () => {
    const s = setup(true);
    const outside = s.host.querySelector<HTMLElement>('[data-testid="outside"]')!;
    const folderEl = s.host.querySelector<HTMLElement>(`[data-key="${s.f1.key}"]`)!;
    const noteEl = s.host.querySelector<HTMLElement>(`[data-key="${s.n1.key}"]`)!;
    const inputEl = s.host.querySelector<HTMLElement>('[data-testid="rename-input"]')!;

    // Focus outside tree: row commands yield.
    outside.focus();
    expect(s.center.run('folder.moveDown')).toBe(false);
    expect(s.center.run('folder.rename')).toBe(false);

    // Focus inside <input> inside tree: row commands yield.
    inputEl.focus();
    expect(s.center.run('folder.moveDown')).toBe(false);
    expect(s.center.run('folder.delete')).toBe(false);

    // Focus on note row: moveDown runs and refocuses; rename/delete yield (folders only).
    noteEl.focus();
    expect(s.center.run('folder.moveDown')).toBe(true);
    expect(s.run).toHaveBeenCalledTimes(1);
    expect(s.focusRow).toHaveBeenCalledWith(s.n1.key);
    expect(s.center.run('folder.rename')).toBe(false);
    expect(s.center.run('folder.delete')).toBe(false);

    // Focus on folder row: rename and delete invoke callbacks with folder id.
    folderEl.focus();
    expect(s.center.run('folder.rename')).toBe(true);
    expect(s.startRename).toHaveBeenCalledWith('f1');
    expect(s.center.run('folder.delete')).toBe(true);
    expect(s.askDelete).toHaveBeenCalledWith('f1');
  });
});
