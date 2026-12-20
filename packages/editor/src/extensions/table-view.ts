/**
 * The GFM table's NodeView (`TableView`), row/column toolbar, drag-to-reorder grips, and
 * per-device column width resize handles (T11, PEN-364).
 */
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Command } from '@tiptap/pm/state';
import { CellSelection, TableMap } from '@tiptap/pm/tables';
import type { NodeView, ViewMutationRecord } from '@tiptap/pm/view';
import { lineIcon, type EditorIconName } from '../icons';
import { asOwnUndoStep } from './block-move';
import {
  alignTableColumn,
  atSelection,
  columnAlign,
  moveTableColumn,
  moveTableRow,
  type ColumnAlign,
  type TableAt,
} from './table-edit';
import { MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH, tableKeys, type TableWidths } from './table-widths';

interface TableAction {
  readonly label: string;
  /** The icon's name in `@penmoss/core/icon-paths` (T39 pass 3, A906). */
  readonly icon: EditorIconName;
  /** Its click id (usage analytics, PEN-175). */
  readonly event: string;
  readonly run: (editor: Editor) => boolean;
  /** Whether it can act where the selection is (a move at the edge cannot). */
  readonly can?: (at: TableAt) => boolean;
  /** A toggle's state where the selection is (the column's alignment). */
  readonly pressed?: (at: TableAt) => boolean;
}

const rows = (at: TableAt) => at.node.childCount;
const columns = (at: TableAt) => TableMap.get(at.node).width;
/** Runs `make`'s command where the selection is, as its own undo step. */
const run = (editor: Editor, make: (at: TableAt) => Command) => {
  const done = asOwnUndoStep(editor.view, () =>
    editor.commands.command(({ state, dispatch, view }) =>
      atSelection(make)(state, dispatch, view),
    ),
  );
  if (done) editor.commands.focus();
  return done;
};
const align = (
  label: string,
  event: string,
  icon: EditorIconName,
  value: ColumnAlign,
): TableAction => ({
  label,
  event,
  icon,
  run: (editor) => run(editor, (at) => alignTableColumn(at.pos, at.column, value)),
  pressed: (at) => columnAlign(at.node, at.column) === value,
});

const ACTIONS: readonly (TableAction | 'separator')[] = [
  {
    label: 'Add Row Above',
    event: 'editor.table.add-row-above',
    icon: 'tableRowAbove',
    run: (editor) => editor.chain().focus().addRowBefore().run(),
  },
  {
    label: 'Add Row Below',
    event: 'editor.table.add-row-below',
    icon: 'tableRowBelow',
    run: (editor) => editor.chain().focus().addRowAfter().run(),
  },
  {
    label: 'Delete Row',
    event: 'editor.table.delete-row',
    icon: 'tableRowDelete',
    run: (editor) => editor.chain().focus().deleteRow().run(),
  },
  {
    label: 'Move Row Up',
    event: 'editor.table.move-row-up',
    icon: 'tableRowUp',
    run: (editor) => run(editor, (at) => moveTableRow(at.pos, at.row, at.row - 1, at.column)),
    can: (at) => at.row > 1,
  },
  {
    label: 'Move Row Down',
    event: 'editor.table.move-row-down',
    icon: 'tableRowDown',
    run: (editor) => run(editor, (at) => moveTableRow(at.pos, at.row, at.row + 1, at.column)),
    can: (at) => at.row >= 1 && at.row < rows(at) - 1,
  },
  'separator',
  {
    label: 'Add Column Left',
    event: 'editor.table.add-column-left',
    icon: 'tableColumnLeft',
    run: (editor) => editor.chain().focus().addColumnBefore().run(),
  },
  {
    label: 'Add Column Right',
    event: 'editor.table.add-column-right',
    icon: 'tableColumnRight',
    run: (editor) => editor.chain().focus().addColumnAfter().run(),
  },
  {
    label: 'Delete Column',
    event: 'editor.table.delete-column',
    icon: 'tableColumnDelete',
    run: (editor) => editor.chain().focus().deleteColumn().run(),
  },
  {
    label: 'Move Column Left',
    event: 'editor.table.move-column-left',
    icon: 'tableColumnMoveLeft',
    run: (editor) => run(editor, (at) => moveTableColumn(at.pos, at.column, at.column - 1, at.row)),
    can: (at) => at.column > 0,
  },
  {
    label: 'Move Column Right',
    event: 'editor.table.move-column-right',
    icon: 'tableColumnMoveRight',
    run: (editor) => run(editor, (at) => moveTableColumn(at.pos, at.column, at.column + 1, at.row)),
    can: (at) => at.column < columns(at) - 1,
  },
  'separator',
  align('Align Left', 'editor.table.align-left', 'alignLeft', 'left'),
  align('Align Centre', 'editor.table.align-center', 'alignCenter', 'center'),
  align('Align Right', 'editor.table.align-right', 'alignRight', 'right'),
  'separator',
  {
    label: 'Delete Table',
    event: 'editor.table.delete-table',
    icon: 'trash',
    run: (editor) => editor.chain().focus().deleteTable().run(),
  },
];

/** The table views on the page by their element, for the plugin that tells them the selection. */
export const tableViews = new WeakMap<Element, TableView>();

/** How far a press moves before it is a drag, not a tap, in pixels. */
const DRAG_SLOP = 4;

/**
 * The table's DOM: a toolbar and grips (shown while the selection is in the table) and a
 * scrolling `<table>` whose `<colgroup>` holds this device's column widths. The buttons act on
 * the cell holding the selection; a row's grip (at its left) and a column's (above it) move it
 * by dragging, and select it by a tap; a header cell's right edge resizes its column.
 */
export class TableView implements NodeView {
  readonly dom: HTMLElement;
  readonly contentDOM: HTMLElement;
  private node: PMNode;
  private readonly table: HTMLTableElement;
  private readonly scroll: HTMLElement;
  private readonly colgroup: HTMLElement;
  private readonly toolbar: HTMLElement;
  private readonly grips: HTMLElement;
  private readonly drop: HTMLElement;
  private readonly buttons: { action: TableAction; button: HTMLButtonElement }[] = [];
  private at: TableAt | null = null;
  private key: string | null = null;
  private header = '';
  private readonly resize: ResizeObserver | null;
  /** The grips and handles drawn now, by kind and index. */
  private readonly gripElements = new Map<string, HTMLButtonElement>();
  /** The widths while a column's edge is dragged, before they are kept. */
  private live: (number | null)[] | null = null;

  constructor(
    node: PMNode,
    private readonly editor: Editor,
    private readonly getPos: () => number | undefined,
    private readonly widths: TableWidths,
  ) {
    this.node = node;
    this.dom = document.createElement('div');
    this.dom.className = 'pm-table';
    tableViews.set(this.dom, this);

    const toolbar = document.createElement('div');
    toolbar.className = 'pm-table-toolbar';
    toolbar.contentEditable = 'false';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', 'Table');
    this.toolbar = toolbar;

    this.grips = document.createElement('div');
    this.grips.className = 'pm-table-grips';
    this.grips.contentEditable = 'false';
    this.drop = document.createElement('div');
    this.drop.className = 'pm-table-drop';
    this.drop.hidden = true;
    this.grips.append(this.drop);

    this.scroll = document.createElement('div');
    this.scroll.className = 'pm-table-scroll';
    this.table = document.createElement('table');
    this.colgroup = document.createElement('colgroup');
    this.contentDOM = document.createElement('tbody');
    this.table.append(this.colgroup, this.contentDOM);
    this.scroll.append(this.table);
    this.dom.append(toolbar, this.grips, this.scroll);
    this.scroll.addEventListener('scroll', () => this.layout(), { passive: true });
    this.resize =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.layout());
    this.resize?.observe(this.table);
    this.applyWidths();
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.applyWidths();
    if (this.at) this.layout();
    return true;
  }

  destroy(): void {
    this.resize?.disconnect();
  }

  /** The toolbar's buttons, made when the table is first selected: a note may hold thousands. */
  private fillToolbar(): void {
    if (this.buttons.length > 0) return;
    const { editor, toolbar } = this;
    for (const action of ACTIONS) {
      if (action === 'separator') {
        const separator = document.createElement('span');
        separator.className = 'pm-table-separator';
        separator.setAttribute('role', 'separator');
        toolbar.append(separator);
        continue;
      }
      const button = document.createElement('button');
      button.type = 'button';
      // An icon with its name as the label and the tooltip (T39 pass 3, A906): seven words
      // were wider than a phone and wrapped.
      button.append(lineIcon(document, action.icon));
      button.setAttribute('aria-label', action.label);
      button.dataset.tip = action.label;
      button.dataset['event'] = action.event;
      if (action.pressed) button.setAttribute('aria-pressed', 'false');
      // Keep the editor's selection (the current cell) while clicking.
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => action.run(editor));
      toolbar.append(button);
      this.buttons.push({ action, button });
    }
  }

  /** The selection is in this table (`at`) or not (null): the toolbar's states and the grips. */
  selected(at: TableAt | null): void {
    this.at = at;
    if (at) this.fillToolbar();
    for (const { action, button } of this.buttons) {
      button.disabled = at !== null && action.can !== undefined && !action.can(at);
      if (action.pressed)
        button.setAttribute('aria-pressed', String(at !== null && action.pressed(at)));
    }
    this.layout();
  }

  /** This table's key among the note's tables, found again when its header changes. */
  private tableKey(): string | null {
    const header = this.node.firstChild?.textContent ?? '';
    if (this.key !== null && header === this.header) return this.key;
    const pos = this.getPos();
    if (pos === undefined) return null;
    this.header = header;
    this.key = tableKeys(this.editor.state.doc).get(pos) ?? null;
    return this.key;
  }

  /** The `<colgroup>` from this device's widths for this table. */
  private applyWidths(): void {
    const count = this.node.firstChild?.childCount ?? 0;
    const key = this.tableKey();
    const kept = this.live ?? (key === null ? undefined : this.widths.get(key));
    const widths = Array.from({ length: count }, (_, column) => kept?.[column] ?? null);
    while (this.colgroup.children.length > count) this.colgroup.lastElementChild!.remove();
    while (this.colgroup.children.length < count)
      this.colgroup.append(document.createElement('col'));
    widths.forEach((width, column) => {
      const col = this.colgroup.children[column] as HTMLElement;
      col.style.width = width === null ? '' : `${width}px`;
    });
    const set = widths.filter((width): width is number => width !== null);
    if (set.length === 0) {
      this.table.style.removeProperty('table-layout');
      this.table.style.removeProperty('width');
      return;
    }
    const least = set.reduce((sum, width) => sum + width, 0) + (count - set.length) * 64;
    this.table.style.tableLayout = 'fixed';
    this.table.style.width = `max(100%, ${least}px)`;
  }

  /** Places the grips and resize handles over the table as it is drawn now. */
  private layout(): void {
    const used = new Set<string>();
    this.placeGrips(used);
    // Grips no longer drawn go; the others stay the same elements, so a drag holds its pointer.
    for (const [name, grip] of this.gripElements) {
      if (used.has(name)) continue;
      grip.remove();
      this.gripElements.delete(name);
    }
  }

  private placeGrips(used: Set<string>): void {
    if (!this.at || !this.editor.isEditable) return;
    const grip = (kind: 'row' | 'column' | 'resize', index: number, label: string) => {
      used.add(`${kind}:${index}`);
      return this.grip(kind, index, label);
    };
    const box = this.dom.getBoundingClientRect();
    const view = this.scroll.getBoundingClientRect();
    const rowsShown = [...this.contentDOM.children] as HTMLElement[];
    rowsShown.forEach((row, index) => {
      if (index === 0) return;
      const rect = row.getBoundingClientRect();
      const handle = grip('row', index, `Move Row ${index}`);
      handle.style.top = `${rect.top - box.top}px`;
      handle.style.height = `${rect.height}px`;
    });
    const header = [...(rowsShown[0]?.children ?? [])] as HTMLElement[];
    const headerRect = rowsShown[0]?.getBoundingClientRect();
    header.forEach((cell, column) => {
      const rect = cell.getBoundingClientRect();
      const left = Math.max(rect.left, view.left);
      const right = Math.min(rect.right, view.right);
      if (right - left > 8) {
        const handle = grip('column', column, `Move Column ${column + 1}`);
        handle.style.left = `${left - box.left}px`;
        handle.style.width = `${right - left}px`;
        handle.style.top = `${view.top - box.top}px`;
      }
      if (rect.right > view.left && rect.right <= view.right + 1 && headerRect) {
        const handle = grip('resize', column, `Resize Column ${column + 1}`);
        handle.style.left = `${rect.right - box.left}px`;
        handle.style.top = `${view.top - box.top}px`;
        handle.style.height = `${headerRect.bottom - view.top}px`;
      }
    });
  }

  /** The grip or handle `kind` `index`, made with its pointer behaviour the first time. */
  private grip(kind: 'row' | 'column' | 'resize', index: number, label: string) {
    const name = `${kind}:${index}`;
    const kept = this.gripElements.get(name);
    if (kept) return kept;
    const grip = document.createElement('button');
    this.gripElements.set(name, grip);
    grip.type = 'button';
    grip.className = `pm-table-grip pm-table-grip-${kind}`;
    grip.tabIndex = -1;
    grip.setAttribute('aria-label', label);
    grip.dataset.tip = kind === 'resize' ? 'Drag to Resize, Double-Click to Reset' : label;
    grip.dataset['event'] =
      kind === 'row'
        ? 'editor.table.row-grip'
        : kind === 'column'
          ? 'editor.table.column-grip'
          : 'editor.table.resize-column';
    grip.addEventListener('mousedown', (down) => down.preventDefault());
    grip.addEventListener('pointerdown', (down) => this.press(down, grip, kind, index));
    if (kind === 'resize') grip.addEventListener('dblclick', () => this.resetWidth(index));
    this.grips.append(grip);
    return grip;
  }

  /** A press on a grip: a drag moves the row or column (or resizes); a tap selects it. */
  private press(
    down: PointerEvent,
    grip: HTMLElement,
    kind: 'row' | 'column' | 'resize',
    index: number,
  ) {
    if (down.button !== 0) return;
    down.preventDefault();
    grip.setPointerCapture?.(down.pointerId);
    const header = this.contentDOM.firstElementChild?.children[index] as HTMLElement | undefined;
    const start = kind === 'resize' ? (header?.getBoundingClientRect().width ?? 0) : 0;
    let dragging = false;
    let target = index;
    const move = (event: PointerEvent) => {
      const dx = event.clientX - down.clientX;
      const dy = event.clientY - down.clientY;
      if (!dragging && Math.hypot(dx, dy) < DRAG_SLOP) return;
      dragging = true;
      if (kind === 'resize') {
        const width = Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, start + dx));
        this.resizeTo(index, Math.round(width));
        return;
      }
      target = this.dropAt(kind, index, kind === 'row' ? event.clientY : event.clientX);
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', cancel);
      this.drop.hidden = true;
      const pos = this.getPos();
      if (pos === undefined) return;
      if (kind === 'resize') {
        if (dragging) this.keepWidths();
        else if (this.live) {
          this.live = null;
          this.applyWidths();
        }
        return;
      }
      const at = this.at;
      if (dragging) {
        if (target === index) return;
        const command =
          kind === 'row'
            ? moveTableRow(pos, index, target, at?.column ?? 0)
            : moveTableColumn(pos, index, target, at?.row ?? 0);
        asOwnUndoStep(this.editor.view, () =>
          this.editor.commands.command(({ state, dispatch }) => command(state, dispatch)),
        );
        this.editor.commands.focus();
        return;
      }
      // A tap: the whole row or column is selected, for the toolbar or a copy.
      const { state } = this.editor;
      const map = TableMap.get(this.node);
      const cell = (row: number, column: number) => pos + 1 + map.map[row * map.width + column]!;
      const selection =
        kind === 'row'
          ? CellSelection.rowSelection(
              state.doc.resolve(cell(index, 0)),
              state.doc.resolve(cell(index, map.width - 1)),
            )
          : CellSelection.colSelection(
              state.doc.resolve(cell(0, index)),
              state.doc.resolve(cell(map.height - 1, index)),
            );
      this.editor.view.dispatch(state.tr.setSelection(selection));
      this.editor.commands.focus();
    };
    const cancel = () => {
      dragging = false;
      up();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', cancel);
  }

  /** Where a dragged row or column would go, with the drop line shown there. */
  private dropAt(kind: 'row' | 'column', from: number, client: number): number {
    const box = this.dom.getBoundingClientRect();
    const cells = (
      kind === 'row'
        ? [...this.contentDOM.children]
        : [...(this.contentDOM.firstElementChild?.children ?? [])]
    ) as HTMLElement[];
    const rects = cells.map((cell) => cell.getBoundingClientRect());
    // The edge before which it goes: 0 is before the first; a body row never goes above the header.
    let edge = rects.findIndex((rect) =>
      kind === 'row' ? client < rect.top + rect.height / 2 : client < rect.left + rect.width / 2,
    );
    if (edge < 0) edge = rects.length;
    if (kind === 'row') edge = Math.max(1, edge);
    const before = rects[edge - 1];
    const after = rects[edge];
    const line =
      kind === 'row'
        ? (after?.top ?? before!.bottom) - box.top
        : (after?.left ?? before!.right) - box.left;
    this.drop.hidden = false;
    this.drop.dataset['kind'] = kind;
    if (kind === 'row') {
      this.drop.style.top = `${line}px`;
      this.drop.style.left = `${this.scroll.getBoundingClientRect().left - box.left}px`;
      this.drop.style.width = `${this.scroll.clientWidth}px`;
      this.drop.style.height = '';
    } else {
      this.drop.style.left = `${line}px`;
      this.drop.style.top = `${this.scroll.getBoundingClientRect().top - box.top}px`;
      this.drop.style.height = `${this.scroll.clientHeight}px`;
      this.drop.style.width = '';
    }
    return edge > from ? edge - 1 : edge;
  }

  /** Every column's width now: as kept, or as drawn when none is kept. */
  private currentWidths(): (number | null)[] {
    const key = this.tableKey();
    const kept = key === null ? undefined : this.widths.get(key);
    const header = [...(this.contentDOM.firstElementChild?.children ?? [])] as HTMLElement[];
    return header.map((cell, index) =>
      kept ? (kept[index] ?? null) : Math.round(cell.getBoundingClientRect().width),
    );
  }

  /**
   * Shows column `column` at `width` while it is dragged. A first width takes every column's
   * drawn width too, so the others hold still.
   */
  private resizeTo(column: number, width: number): void {
    const widths = this.live ?? this.currentWidths();
    widths[column] = width;
    this.live = widths;
    this.applyWidths();
    this.layout();
  }

  /** Keeps the dragged widths on this device. */
  private keepWidths(): void {
    const key = this.tableKey();
    if (key !== null && this.live) this.widths.set(key, this.live);
    this.live = null;
    this.applyWidths();
    this.layout();
  }

  /** A double-click on the edge: the column is as wide as it needs again. */
  private resetWidth(column: number): void {
    const key = this.tableKey();
    const kept = key === null ? undefined : this.widths.get(key);
    if (key === null || !kept) return;
    const next = [...kept];
    next[column] = null;
    this.widths.set(key, next.some((width) => width !== null) ? next : null);
    this.applyWidths();
    this.layout();
  }

  stopEvent(event: Event): boolean {
    const target = event.target;
    return target instanceof Node && !this.contentDOM.contains(target) && this.dom.contains(target);
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    if (mutation.type === 'selection') return false;
    return !this.contentDOM.contains(mutation.target);
  }
}
