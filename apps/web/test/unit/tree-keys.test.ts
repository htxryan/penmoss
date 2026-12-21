// @vitest-environment happy-dom
/**
 * Unit tests for folder-tree keyboard navigation and selection keys (PEN-409):
 * verifies ArrowUp/Down (with Shift range selection and modifier bypass), Space,
 * ContextMenu / Shift+F10, Escape, Home / End, ArrowRight / ArrowLeft, Enter,
 * and input-element exclusion.
 */
import type { KeyboardEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { FolderRow, NoteRow, Row } from '../../src/workspace/model';
import { onTreeKeyDown, type TreeKeysContext } from '../../src/workspace/tree-keys';
import type { TreeSelection } from '../../src/workspace/tree-selection';

function folderRow(
  id: string,
  opts: Partial<Omit<FolderRow, 'kind' | 'id' | 'key'>> = {},
): FolderRow {
  return {
    kind: 'folder',
    id,
    key: `folder:${id}`,
    name: opts.name ?? id,
    level: opts.level ?? 1,
    parentId: opts.parentId ?? null,
    setSize: opts.setSize ?? 1,
    posInSet: opts.posInSet ?? 1,
    expanded: opts.expanded ?? false,
    hasChildren: opts.hasChildren ?? false,
    sortMode: opts.sortMode ?? 'manual',
  };
}

function noteRow(id: string, opts: Partial<Omit<NoteRow, 'kind' | 'id' | 'key'>> = {}): NoteRow {
  return {
    kind: 'note',
    id,
    key: `note:${id}`,
    title: opts.title ?? id,
    untitled: opts.untitled ?? false,
    level: opts.level ?? 1,
    parentId: opts.parentId ?? null,
    setSize: opts.setSize ?? 1,
    posInSet: opts.posInSet ?? 1,
  };
}

function makeSelection(overrides: Partial<TreeSelection> = {}): TreeSelection {
  return {
    selected: [],
    setSelection: vi.fn(),
    anchor: null,
    setAnchor: vi.fn(),
    pickedFolders: [],
    setPicked: vi.fn(),
    pickAnchor: null,
    setPickAnchor: vi.fn(),
    pickRange: vi.fn(),
    selectRange: vi.fn(),
    toggleSelected: vi.fn(),
    menu: null,
    setMenu: vi.fn(),
    openMenu: vi.fn(),
    ...overrides,
  };
}

function keyEvent(
  target: HTMLElement,
  key: string,
  mods: Partial<Pick<KeyboardEvent, 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>> = {},
) {
  const preventDefault = vi.fn();
  const stopPropagation = vi.fn();
  const event = {
    key,
    target,
    shiftKey: mods.shiftKey ?? false,
    altKey: mods.altKey ?? false,
    metaKey: mods.metaKey ?? false,
    ctrlKey: mods.ctrlKey ?? false,
    preventDefault,
    stopPropagation,
  } as unknown as KeyboardEvent<HTMLDivElement>;
  return { event, preventDefault, stopPropagation };
}

function rowEl(key: string): HTMLDivElement {
  const el = document.createElement('div');
  el.dataset.key = key;
  el.getBoundingClientRect = () =>
    ({ left: 10, bottom: 50, top: 20, right: 120, width: 110, height: 30 }) as DOMRect;
  return el;
}

describe('onTreeKeyDown', () => {
  const f1 = folderRow('f1', { expanded: true, hasChildren: true });
  const n1 = noteRow('n1', { parentId: 'f1', level: 2 });
  const n2 = noteRow('n2', { parentId: 'f1', level: 2 });
  const f2 = folderRow('f2', { expanded: false, hasChildren: false });
  const rows: readonly Row[] = [f1, n1, n2, f2];

  function setup(selectionOverrides: Partial<TreeSelection> = {}) {
    const selection = makeSelection(selectionOverrides);
    const focusRow = vi.fn();
    const setExpanded = vi.fn();
    const openNote = vi.fn();
    const activateFolder = vi.fn();
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const context: TreeKeysContext = {
      rows,
      rowOf: (el) => (el?.dataset.key ? byKey.get(el.dataset.key) : undefined),
      selection,
      focusRow,
      setExpanded,
      openNote,
      activateFolder,
    };
    return { context, selection, focusRow, setExpanded, openNote, activateFolder };
  }

  it('ignores key events originating inside an <input> element', () => {
    const { context, focusRow } = setup();
    const container = rowEl(n1.key);
    const input = document.createElement('input');
    container.append(input);
    const { event, preventDefault } = keyEvent(input, 'ArrowDown');
    onTreeKeyDown(event, context);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(focusRow).not.toHaveBeenCalled();
  });

  it('moves focus with ArrowDown / ArrowUp and ignores Alt/Meta/Ctrl arrows', () => {
    const { context, focusRow } = setup();
    const el1 = rowEl(n1.key);

    const down = keyEvent(el1, 'ArrowDown');
    onTreeKeyDown(down.event, context);
    expect(down.preventDefault).toHaveBeenCalled();
    expect(focusRow).toHaveBeenCalledWith(n2.key);

    const up = keyEvent(el1, 'ArrowUp');
    onTreeKeyDown(up.event, context);
    expect(focusRow).toHaveBeenCalledWith(f1.key);

    // At boundary: does not throw or call focusRow.
    focusRow.mockClear();
    onTreeKeyDown(keyEvent(rowEl(f1.key), 'ArrowUp').event, context);
    onTreeKeyDown(keyEvent(rowEl(f2.key), 'ArrowDown').event, context);
    expect(focusRow).not.toHaveBeenCalled();

    // Modified arrows yield to commands (Alt+Up/Down).
    for (const mod of [{ altKey: true }, { metaKey: true }, { ctrlKey: true }]) {
      const m = keyEvent(el1, 'ArrowDown', mod);
      onTreeKeyDown(m.event, context);
      expect(m.preventDefault).not.toHaveBeenCalled();
      expect(focusRow).not.toHaveBeenCalled();
    }
  });

  it('extends note selection on Shift+ArrowDown and initializes anchor', () => {
    const { context, selection, focusRow } = setup();
    onTreeKeyDown(keyEvent(rowEl(n1.key), 'ArrowDown', { shiftKey: true }).event, context);
    expect(focusRow).toHaveBeenCalledWith(n2.key);
    expect(selection.setSelection).toHaveBeenCalledWith(['n1', 'n2']);
    expect(selection.setAnchor).toHaveBeenCalledWith('n1');
  });

  it('toggles note selection on Space and ignores Space on folders or with modifiers', () => {
    const { context, selection } = setup();
    onTreeKeyDown(keyEvent(rowEl(n1.key), ' ').event, context);
    expect(selection.toggleSelected).toHaveBeenCalledWith(n1);

    vi.mocked(selection.toggleSelected).mockClear();
    onTreeKeyDown(keyEvent(rowEl(f1.key), ' ').event, context);
    onTreeKeyDown(keyEvent(rowEl(n1.key), ' ', { ctrlKey: true }).event, context);
    expect(selection.toggleSelected).not.toHaveBeenCalled();
  });

  it('opens context menu on ContextMenu and Shift+F10, but ignores plain F10', () => {
    const { context, selection } = setup();
    const el = rowEl(n1.key);

    onTreeKeyDown(keyEvent(el, 'F10').event, context);
    expect(selection.openMenu).not.toHaveBeenCalled();

    onTreeKeyDown(keyEvent(el, 'F10', { shiftKey: true }).event, context);
    expect(selection.openMenu).toHaveBeenCalledWith(n1, 34, 50);

    vi.mocked(selection.openMenu).mockClear();
    onTreeKeyDown(keyEvent(el, 'ContextMenu').event, context);
    expect(selection.openMenu).toHaveBeenCalledWith(n1, 34, 50);
  });

  it('collapses multi-selection on Escape (keeping focused note or clearing on folder)', () => {
    // Single note with no picked folders: Escape does nothing.
    const single = setup({ selected: ['n1'], pickedFolders: [] });
    const e0 = keyEvent(rowEl(n1.key), 'Escape');
    onTreeKeyDown(e0.event, single.context);
    expect(e0.preventDefault).not.toHaveBeenCalled();

    // Multi-note selection on note row: narrows to focused note.
    const multi = setup({ selected: ['n1', 'n2'], pickedFolders: [] });
    onTreeKeyDown(keyEvent(rowEl(n2.key), 'Escape').event, multi.context);
    expect(multi.selection.setSelection).toHaveBeenCalledWith(['n2']);
    expect(multi.selection.setPicked).toHaveBeenCalledWith([]);

    // Picked folder on folder row: clears both.
    const onFolder = setup({ selected: ['n1'], pickedFolders: ['f1'] });
    onTreeKeyDown(keyEvent(rowEl(f1.key), 'Escape').event, onFolder.context);
    expect(onFolder.selection.setSelection).toHaveBeenCalledWith([]);
    expect(onFolder.selection.setPicked).toHaveBeenCalledWith([]);
  });

  it('jumps to first/last row on Home/End', () => {
    const { context, focusRow } = setup();
    onTreeKeyDown(keyEvent(rowEl(n1.key), 'Home').event, context);
    expect(focusRow).toHaveBeenCalledWith(f1.key);
    onTreeKeyDown(keyEvent(rowEl(n1.key), 'End').event, context);
    expect(focusRow).toHaveBeenCalledWith(f2.key);
  });

  it('expands/descends on ArrowRight and collapses/climbs on ArrowLeft', () => {
    const { context, focusRow, setExpanded } = setup();
    // Closed folder opens on ArrowRight.
    onTreeKeyDown(keyEvent(rowEl(f2.key), 'ArrowRight').event, context);
    expect(setExpanded).toHaveBeenCalledWith(['f2'], true);

    // Expanded folder descends into first child on ArrowRight.
    onTreeKeyDown(keyEvent(rowEl(f1.key), 'ArrowRight').event, context);
    expect(focusRow).toHaveBeenCalledWith(n1.key);

    // Expanded folder collapses on ArrowLeft.
    setExpanded.mockClear();
    onTreeKeyDown(keyEvent(rowEl(f1.key), 'ArrowLeft').event, context);
    expect(setExpanded).toHaveBeenCalledWith(['f1'], false);

    // Child note climbs to parent folder on ArrowLeft.
    focusRow.mockClear();
    onTreeKeyDown(keyEvent(rowEl(n2.key), 'ArrowLeft').event, context);
    expect(focusRow).toHaveBeenCalledWith(f1.key);
  });

  it('selects and opens notes on Enter and activates folders on Enter', () => {
    const { context, selection, openNote, activateFolder } = setup();
    onTreeKeyDown(keyEvent(rowEl(n1.key), 'Enter').event, context);
    expect(selection.setSelection).toHaveBeenCalledWith(['n1']);
    expect(selection.setAnchor).toHaveBeenCalledWith('n1');
    expect(openNote).toHaveBeenCalledWith(n1);

    onTreeKeyDown(keyEvent(rowEl(f1.key), 'Enter').event, context);
    expect(activateFolder).toHaveBeenCalledWith(f1);
  });
});
