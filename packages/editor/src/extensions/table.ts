/**
 * GFM tables (T11): TipTap's table nodes with core's model (inline-only
 * cells, A9), a row and column toolbar, Tab/Shift-Tab between cells
 * (TipTap's keymap: Tab in the last cell adds a row), a `| a | b |` + Enter
 * shortcut, and one header row, as GFM requires. PEN-364 adds Enter to the
 * cell below, moving rows and columns (the toolbar, and grips to drag),
 * column alignment, and column widths kept on this device.
 */
import { Extension, InputRule, type Editor } from '@tiptap/core';
import { Table, TableRow, type TableOptions } from '@tiptap/extension-table';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import {
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Command,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { CellSelection, TableMap } from '@tiptap/pm/tables';
import {
  Decoration,
  DecorationSet,
  type EditorView,
  type NodeView,
  type ViewMutationRecord,
} from '@tiptap/pm/view';
import { asOwnUndoStep } from './block-move';
import { changedNodes } from './changes';
import {
  alignTableColumn,
  atSelection,
  breakInTableCell,
  columnAlign,
  enterInTableCell,
  moveTableColumn,
  moveTableRow,
  tableAt,
  type ColumnAlign,
  type TableAt,
} from './table-edit';
import {
  MAX_COLUMN_WIDTH,
  memoryTableWidths,
  MIN_COLUMN_WIDTH,
  tableKeys,
  type TableWidths,
} from './table-widths';
import { ICON_PATHS, lineIcon } from '../icons';

/** `| Name | Status |` on its own line, then Enter. */
const TABLE_ROW = /^\s*\|((?:[^|\n]*\|)+)\s*\n$/;

/** The cells of a typed `| a | b |` row (escaped pipes are not split). */
function splitRow(cells: string): string[] {
  return cells
    .split(/(?<!\\)\|/)
    .slice(0, -1)
    .map((cell) => cell.trim().replaceAll('\\|', '|'));
}

/** A table with `headers` as its header row and one empty body row. */
export function tableFromHeaders(schema: Schema, headers: readonly string[]): PMNode {
  const { table, tableRow, tableHeader, tableCell } = schema.nodes;
  const header = headers.map((text) => tableHeader!.create(null, text ? schema.text(text) : null));
  const body = headers.map(() => tableCell!.create());
  return table!.create(null, [tableRow!.create(null, header), tableRow!.create(null, body)]);
}

interface TableAction {
  readonly label: string;
  /** The icon's path data, on the app's 24-unit line grid (T39 pass 3, A906). */
  readonly icon: string;
  /** Its click id (usage analytics, PEN-175). */
  readonly event: string;
  readonly run: (editor: Editor) => boolean;
  /** Whether it can act where the selection is (a move at the edge cannot). */
  readonly can?: (at: TableAt) => boolean;
  /** A toggle's state where the selection is (the column's alignment). */
  readonly pressed?: (at: TableAt) => boolean;
}

// A row is a wide box and a column a tall one; + adds on the side it names, × deletes it.
const ROW_ABOVE = 'M4.5 11.5h15v7h-15zM12 3.5v5M9.5 6h5';
const ROW_BELOW = 'M4.5 5.5h15v7h-15zM12 15.5v5M9.5 18h5';
const ROW_DELETE = 'M3.5 8.5h17v7h-17zM10 10l4 4M14 10l-4 4';
const COLUMN_LEFT = 'M11.5 4.5h7v15h-7zM6 9.5v5M3.5 12h5';
const COLUMN_RIGHT = 'M5.5 4.5h7v15h-7zM18 9.5v5M15.5 12h5';
const COLUMN_DELETE = 'M8.5 3.5h7v17h-7zM10 10l4 4M14 10l-4 4';
const TABLE_DELETE = ICON_PATHS.trash;
// PEN-364: a row or column box with an arrow the way it moves, and three alignments' lines.
const ROW_UP = 'M4.5 12.5h15v7h-15zM12 9.5v-6M9.5 6 12 3.5 14.5 6';
const ROW_DOWN = 'M4.5 4.5h15v7h-15zM12 14.5v6M9.5 18l2.5 2.5 2.5-2.5';
const COLUMN_MOVE_LEFT = 'M12.5 4.5h7v15h-7zM9.5 12h-6M6 9.5 3.5 12 6 14.5';
const COLUMN_MOVE_RIGHT = 'M4.5 4.5h7v15h-7zM14.5 12h6M18 9.5l2.5 2.5-2.5 2.5';
const ALIGN_LEFT = 'M4 6h16M4 10h10M4 14h16M4 18h10';
const ALIGN_CENTER = 'M4 6h16M7 10h10M4 14h16M7 18h10';
const ALIGN_RIGHT = 'M4 6h16M10 10h10M4 14h16M10 18h10';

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
const align = (label: string, event: string, icon: string, value: ColumnAlign): TableAction => ({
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
    icon: ROW_ABOVE,
    run: (editor) => editor.chain().focus().addRowBefore().run(),
  },
  {
    label: 'Add Row Below',
    event: 'editor.table.add-row-below',
    icon: ROW_BELOW,
    run: (editor) => editor.chain().focus().addRowAfter().run(),
  },
  {
    label: 'Delete Row',
    event: 'editor.table.delete-row',
    icon: ROW_DELETE,
    run: (editor) => editor.chain().focus().deleteRow().run(),
  },
  {
    label: 'Move Row Up',
    event: 'editor.table.move-row-up',
    icon: ROW_UP,
    run: (editor) => run(editor, (at) => moveTableRow(at.pos, at.row, at.row - 1, at.column)),
    can: (at) => at.row > 1,
  },
  {
    label: 'Move Row Down',
    event: 'editor.table.move-row-down',
    icon: ROW_DOWN,
    run: (editor) => run(editor, (at) => moveTableRow(at.pos, at.row, at.row + 1, at.column)),
    can: (at) => at.row >= 1 && at.row < rows(at) - 1,
  },
  'separator',
  {
    label: 'Add Column Left',
    event: 'editor.table.add-column-left',
    icon: COLUMN_LEFT,
    run: (editor) => editor.chain().focus().addColumnBefore().run(),
  },
  {
    label: 'Add Column Right',
    event: 'editor.table.add-column-right',
    icon: COLUMN_RIGHT,
    run: (editor) => editor.chain().focus().addColumnAfter().run(),
  },
  {
    label: 'Delete Column',
    event: 'editor.table.delete-column',
    icon: COLUMN_DELETE,
    run: (editor) => editor.chain().focus().deleteColumn().run(),
  },
  {
    label: 'Move Column Left',
    event: 'editor.table.move-column-left',
    icon: COLUMN_MOVE_LEFT,
    run: (editor) => run(editor, (at) => moveTableColumn(at.pos, at.column, at.column - 1, at.row)),
    can: (at) => at.column > 0,
  },
  {
    label: 'Move Column Right',
    event: 'editor.table.move-column-right',
    icon: COLUMN_MOVE_RIGHT,
    run: (editor) => run(editor, (at) => moveTableColumn(at.pos, at.column, at.column + 1, at.row)),
    can: (at) => at.column < columns(at) - 1,
  },
  'separator',
  align('Align Left', 'editor.table.align-left', ALIGN_LEFT, 'left'),
  align('Align Centre', 'editor.table.align-center', ALIGN_CENTER, 'center'),
  align('Align Right', 'editor.table.align-right', ALIGN_RIGHT, 'right'),
  'separator',
  {
    label: 'Delete Table',
    event: 'editor.table.delete-table',
    icon: TABLE_DELETE,
    run: (editor) => editor.chain().focus().deleteTable().run(),
  },
];

/** The table views on the page by their element, for the plugin that tells them the selection. */
const tableViews = new WeakMap<Element, TableView>();

/** How far a press moves before it is a drag, not a tap, in pixels. */
const DRAG_SLOP = 4;

/**
 * The table's DOM: a toolbar and grips (shown while the selection is in the table) and a
 * scrolling `<table>` whose `<colgroup>` holds this device's column widths. The buttons act on
 * the cell holding the selection; a row's grip (at its left) and a column's (above it) move it
 * by dragging, and select it by a tap; a header cell's right edge resizes its column.
 */
class TableView implements NodeView {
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
    const grip = (
      kind: 'row' | 'column' | 'resize',
      index: number,
      label: string,
      event: string,
    ) => {
      used.add(`${kind}:${index}`);
      return this.grip(kind, index, label, event);
    };
    const box = this.dom.getBoundingClientRect();
    const view = this.scroll.getBoundingClientRect();
    const rowsShown = [...this.contentDOM.children] as HTMLElement[];
    rowsShown.forEach((row, index) => {
      if (index === 0) return;
      const rect = row.getBoundingClientRect();
      const handle = grip('row', index, `Move Row ${index}`, 'editor.table.row-grip');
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
        const handle = grip(
          'column',
          column,
          `Move Column ${column + 1}`,
          'editor.table.column-grip',
        );
        handle.style.left = `${left - box.left}px`;
        handle.style.width = `${right - left}px`;
        handle.style.top = `${view.top - box.top}px`;
      }
      if (rect.right > view.left && rect.right <= view.right + 1 && headerRect) {
        const handle = grip(
          'resize',
          column,
          `Resize Column ${column + 1}`,
          'editor.table.resize-column',
        );
        handle.style.left = `${rect.right - box.left}px`;
        handle.style.top = `${view.top - box.top}px`;
        handle.style.height = `${headerRect.bottom - view.top}px`;
      }
    });
  }

  /** The grip or handle `kind` `index`, made with its pointer behaviour the first time. */
  private grip(kind: 'row' | 'column' | 'resize', index: number, label: string, event: string) {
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
    grip.dataset['event'] = event;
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

/** The table holding the selection, if any. */
function selectedTable(state: EditorState): { pos: number; node: PMNode } | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === 'table') return { pos: $from.before(depth), node };
  }
  return null;
}

/**
 * GFM tables have exactly one header row: the first. Adding a row above the
 * header, or deleting it, would otherwise leave header cells in the body or
 * none at the top. Local edits only; the collab guard skips binding renders.
 */
function headerRowFixes(
  transactions: readonly Transaction[],
  state: EditorState,
): Transaction | null {
  if (!transactions.some((tr) => tr.docChanged)) return null;
  const { tableHeader, tableCell } = state.schema.nodes;
  if (!tableHeader || !tableCell) return null;
  const tr = state.tr;
  const tables = changedNodes(state.doc, transactions, (node) => node.type.name === 'table');
  for (const [pos, table] of tables) {
    table.forEach((row, rowOffset, rowIndex) => {
      const wanted = rowIndex === 0 ? tableHeader : tableCell;
      row.forEach((cell, cellOffset) => {
        if (cell.type !== wanted) {
          tr.setNodeMarkup(pos + 1 + rowOffset + 1 + cellOffset, wanted, cell.attrs);
        }
      });
    });
  }
  return tr.docChanged ? tr : null;
}

const isCell = (node: PMNode) => {
  const role = node.type.spec.tableRole as string | undefined;
  return role === 'cell' || role === 'header_cell';
};

/**
 * ArrowUp/ArrowDown from the first or last line of a cell: to the cell above
 * or below, or out of the table. prosemirror-tables does this only for cells
 * holding paragraphs; GFM cells hold inline content directly (core schema),
 * and the browser's own vertical movement can land the caret between cells.
 */
function moveVertically(dir: 1 | -1): Command {
  return (state, dispatch, view) => {
    const { selection } = state;
    if (!(selection instanceof TextSelection) || !selection.empty) return false;
    const { $head } = selection;
    if (!isCell($head.parent) || $head.depth < 3) return false;
    if (view && !view.endOfTextblock(dir > 0 ? 'down' : 'up')) return false;
    const table = $head.node(-2);
    const tableStart = $head.start(-2);
    const map = TableMap.get(table);
    const rect = map.findCell($head.before() - tableStart);
    const row = dir > 0 ? rect.bottom : rect.top - 1;
    const tr = state.tr;
    if (row >= 0 && row < map.height) {
      const target = tableStart + map.map[row * map.width + rect.left]!;
      const cell = tr.doc.nodeAt(target)!;
      tr.setSelection(
        TextSelection.create(tr.doc, dir > 0 ? target + 1 : target + cell.nodeSize - 1),
      );
    } else {
      const edge = dir > 0 ? $head.after(-2) : $head.before(-2);
      const next = Selection.findFrom(tr.doc.resolve(edge), dir, true);
      if (next) {
        tr.setSelection(next);
      } else {
        // Nothing to move to: open a paragraph there, as leaving a code block does.
        tr.insert(edge, state.schema.nodes['paragraph']!.create());
        tr.setSelection(TextSelection.create(tr.doc, edge + 1));
      }
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

const activeTableKey = new PluginKey('penmossActiveTable');

/** Marks the table holding the selection, which shows its toolbar, and tells its view where. */
const activeTable = new Plugin({
  key: activeTableKey,
  view: () => {
    let shown: TableView | null = null;
    const tell = (view: EditorView) => {
      const at = tableAt(view.state);
      const dom = at ? view.nodeDOM(at.pos) : null;
      const next = (dom instanceof Element && tableViews.get(dom)) || null;
      if (shown && shown !== next) shown.selected(null);
      shown = next;
      next?.selected(at);
    };
    return {
      update: (view, previous) => {
        if (previous.doc === view.state.doc && previous.selection.eq(view.state.selection)) return;
        tell(view);
      },
      destroy: () => shown?.selected(null),
    };
  },
  props: {
    decorations(state) {
      const table = selectedTable(state);
      if (!table) return DecorationSet.empty;
      return DecorationSet.create(state.doc, [
        Decoration.node(table.pos, table.pos + table.node.nodeSize, {
          class: 'pm-table-active',
        }),
      ]);
    },
  },
});

/**
 * GFM cells hold inline content, so each cell is a textblock, and the gap
 * cursor would treat the space between two cells as a place to type (a new
 * cell). Rows never take a gap cursor.
 */
export const PenmossTableRow = TableRow.extend({ allowGapCursor: false });

export interface PenmossTableOptions {
  /** Where this device keeps the note's column widths (PEN-364); in memory by default. */
  readonly widths: TableWidths;
}

/** TipTap's table with Penmoss's view and header rule (cells come from core: inline only). */
export const PenmossTable = Table.extend<TableOptions & PenmossTableOptions>({
  addOptions() {
    return { ...this.parent!(), widths: memoryTableWidths() };
  },
  addNodeView() {
    const widths = this.options.widths;
    return ({ node, editor, getPos }) =>
      new TableView(
        node,
        editor,
        () => (typeof getPos === 'function' ? getPos() : undefined),
        widths,
      );
  },
});

/**
 * The `| a | b |` + Enter shortcut, vertical arrows, Enter to the cell below, the toolbar
 * highlight and the header-row rule.
 */
export const TableShortcuts = Extension.create({
  name: 'tableShortcuts',

  addKeyboardShortcuts() {
    const run = (dir: 1 | -1) => () =>
      moveVertically(dir)(this.editor.state, this.editor.view.dispatch, this.editor.view);
    return {
      ArrowDown: run(1),
      ArrowUp: run(-1),
      // PEN-364: Enter goes to the cell below; Shift+Enter breaks the line (`<br>`).
      Enter: () => enterInTableCell(this.editor.state, this.editor.view.dispatch),
      'Shift-Enter': () => breakInTableCell(this.editor.state, this.editor.view.dispatch),
    };
  },

  addInputRules() {
    return [
      new InputRule({
        find: TABLE_ROW,
        handler: ({ state, match }) => {
          const { $from } = state.selection;
          if ($from.parent.type.name !== 'paragraph' || !match[1]) return null;
          const headers = splitRow(match[1]);
          if (headers.length === 0 || selectedTable(state)) return null;
          const table = tableFromHeaders(state.schema, headers);
          const start = $from.before();
          state.tr.replaceWith(start, $from.after(), table);
          // The first body cell: past the table, the header row, and the first cell's open tag.
          const headerRow = table.firstChild!;
          const firstBodyCell = start + 1 + headerRow.nodeSize + 1 + 1;
          state.tr.setSelection(TextSelection.create(state.tr.doc, firstBodyCell));
          return undefined;
        },
      }),
    ];
  },

  addProseMirrorPlugins() {
    return [
      activeTable,
      new Plugin({
        key: new PluginKey('penmossTableHeaderRow'),
        appendTransaction: (transactions, _old, state) => headerRowFixes(transactions, state),
      }),
    ];
  },
});
