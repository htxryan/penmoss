/**
 * Table editing (PEN-364): moving a row or a column, a column's alignment, and Enter to the cell
 * below. Each is one transaction, so one undo step. GFM tables have one header row, the first:
 * a body row never moves above it, and the header row never moves. A column's alignment is GFM's
 * (`:--`, `:-:`, `--:`), kept on each of its cells, which the codec writes from the header's.
 */
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type Command, type EditorState, type Transaction } from '@tiptap/pm/state';
import { CellSelection, TableMap } from '@tiptap/pm/tables';

export type ColumnAlign = 'left' | 'center' | 'right';

/** Where the selection is in a table: the table, its position, and the cell's row and column. */
export interface TableAt {
  readonly pos: number;
  readonly node: PMNode;
  readonly row: number;
  readonly column: number;
}

const isTable = (node: PMNode) => node.type.spec['tableRole'] === 'table';

/** The table holding the selection's head, and which cell; null outside a table. */
export function tableAt(state: EditorState): TableAt | null {
  const { selection } = state;
  const $cell = selection instanceof CellSelection ? selection.$headCell : null;
  const $at = $cell ?? selection.$head;
  for (let depth = $at.depth; depth >= 0; depth -= 1) {
    const node = $at.node(depth);
    if (!isTable(node)) continue;
    const pos = depth === 0 ? -1 : $at.before(depth);
    if (pos < 0) return null;
    const map = TableMap.get(node);
    // The cell: just after `$cell`, or the node two levels under the table holding the head.
    const cellPos = $cell ? $cell.pos : $at.depth >= depth + 2 ? $at.before(depth + 2) : null;
    if (cellPos === null) return { pos, node, row: 0, column: 0 };
    const rect = map.findCell(cellPos - pos - 1);
    return { pos, node, row: rect.top, column: rect.left };
  }
  return null;
}

/** The table at `pos`, or null when something else is there now. */
function tableNodeAt(state: EditorState, pos: number): PMNode | null {
  const node = pos >= 0 ? state.doc.nodeAt(pos) : null;
  return node && isTable(node) ? node : null;
}

/** The start of the cell at `row`, `column` of the table at `pos` in `doc`. */
function cellStart(doc: PMNode, pos: number, row: number, column: number): number {
  const table = doc.nodeAt(pos)!;
  const map = TableMap.get(table);
  return pos + 1 + map.map[row * map.width + column]!;
}

/** The caret at the end of the cell at `row`, `column`. */
function caretIn(tr: Transaction, pos: number, row: number, column: number): Transaction {
  const start = cellStart(tr.doc, pos, row, column);
  const cell = tr.doc.nodeAt(start)!;
  return tr.setSelection(TextSelection.create(tr.doc, start + cell.nodeSize - 1));
}

/**
 * Moves body row `from` to `to` (rows counted from the header, 0): the header row stays first.
 * The caret goes with the row, in `column`.
 */
export function moveTableRow(pos: number, from: number, to: number, column = 0): Command {
  return (state, dispatch) => {
    const table = tableNodeAt(state, pos);
    if (!table) return false;
    const last = table.childCount - 1;
    if (from < 1 || to < 1 || from > last || to > last || from === to) return false;
    if (dispatch) {
      const row = table.child(from);
      let start = pos + 1;
      for (let index = 0; index < from; index += 1) start += table.child(index).nodeSize;
      const tr = state.tr.delete(start, start + row.nodeSize);
      const moved = tr.doc.nodeAt(pos)!;
      let at = pos + 1;
      for (let index = 0; index < to; index += 1) at += moved.child(index).nodeSize;
      tr.insert(at, row);
      dispatch(caretIn(tr, pos, to, Math.min(column, row.childCount - 1)).scrollIntoView());
    }
    return true;
  };
}

/** Moves column `from` to `to`, with its header and its alignment; the caret goes with it. */
export function moveTableColumn(pos: number, from: number, to: number, row = 0): Command {
  return (state, dispatch) => {
    const table = tableNodeAt(state, pos);
    if (!table) return false;
    const map = TableMap.get(table);
    if (from < 0 || to < 0 || from >= map.width || to >= map.width || from === to) return false;
    // GFM cells never span; a table that does (pasted HTML) is left alone.
    let spans = false;
    table.descendants((node) => {
      if (Number(node.attrs['colspan'] ?? 1) > 1 || Number(node.attrs['rowspan'] ?? 1) > 1) {
        spans = true;
      }
      return !spans && node.type.spec['tableRole'] === 'row';
    });
    if (spans) return false;
    if (dispatch) {
      const tr = state.tr;
      // Each row anew, from the last, so the earlier rows' positions hold.
      let start = pos + 1 + table.content.size;
      for (let index = table.childCount - 1; index >= 0; index -= 1) {
        const current = table.child(index);
        start -= current.nodeSize;
        if (current.childCount !== map.width) continue;
        const cells: PMNode[] = [];
        current.forEach((cell) => cells.push(cell));
        const [moved] = cells.splice(from, 1);
        cells.splice(to, 0, moved!);
        tr.replaceWith(start, start + current.nodeSize, current.copy(Fragment.from(cells)));
      }
      dispatch(caretIn(tr, pos, row, to).scrollIntoView());
    }
    return true;
  };
}

/** The alignment column `column` has (its header cell's), or null. */
export function columnAlign(table: PMNode, column: number): ColumnAlign | null {
  const header = table.firstChild?.maybeChild(column);
  return (header?.attrs['align'] as ColumnAlign | null | undefined) ?? null;
}

/** Aligns column `column`; asking for the alignment it has takes it off (GFM's default). */
export function alignTableColumn(pos: number, column: number, align: ColumnAlign): Command {
  return (state, dispatch) => {
    const table = tableNodeAt(state, pos);
    if (!table) return false;
    const map = TableMap.get(table);
    if (column < 0 || column >= map.width) return false;
    if (dispatch) {
      const next = columnAlign(table, column) === align ? null : align;
      const tr = state.tr;
      for (let row = 0; row < map.height; row += 1) {
        const at = pos + 1 + map.map[row * map.width + column]!;
        const cell = tr.doc.nodeAt(at)!;
        tr.setNodeMarkup(at, undefined, { ...cell.attrs, align: next });
      }
      dispatch(tr);
    }
    return true;
  };
}

/**
 * Enter in a cell (PEN-364): the caret goes to the cell below, and from the last row a new row
 * is added first, as a spreadsheet does.
 */
export const enterInTableCell: Command = (state, dispatch) => {
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return false;
  const role = selection.$head.parent.type.spec['tableRole'] as string | undefined;
  if (role !== 'cell' && role !== 'header_cell') return false;
  const at = tableAt(state);
  if (!at) return false;
  if (dispatch) {
    const map = TableMap.get(at.node);
    const tr = state.tr;
    const below = at.row + 1;
    if (below >= map.height) {
      // A body row of empty cells, each aligned as its column is.
      const { tableRow, tableCell } = state.schema.nodes;
      const cells = Array.from({ length: map.width }, (_, column) =>
        tableCell!.createAndFill({ align: columnAlign(at.node, column) })!,
      );
      tr.insert(at.pos + at.node.nodeSize - 1, tableRow!.create(null, cells));
    }
    dispatch(caretIn(tr, at.pos, below, at.column).scrollIntoView());
  }
  return true;
};

/**
 * Shift+Enter in a cell: a line break, written `<br>` in GFM. TipTap's hard break refuses cells
 * (they are isolating), so the table has its own.
 */
export const breakInTableCell: Command = (state, dispatch) => {
  const { selection, schema } = state;
  const role = selection.$from.parent.type.spec['tableRole'] as string | undefined;
  const hardBreak = schema.nodes['hardBreak'];
  if ((role !== 'cell' && role !== 'header_cell') || !hardBreak) return false;
  if (!(selection instanceof TextSelection) || selection.$from.parent !== selection.$to.parent) {
    return false;
  }
  if (dispatch) {
    const marks = state.storedMarks ?? selection.$from.marks();
    const tr = state.tr.replaceSelectionWith(hardBreak.create(), false);
    dispatch(tr.ensureMarks(marks).scrollIntoView());
  }
  return true;
};

/** A command run where the selection is: the table, the cell's row and column. */
export function atSelection(make: (at: TableAt) => Command): Command {
  return (state, dispatch, view) => {
    const at = tableAt(state);
    return at ? make(at)(state, dispatch, view) : false;
  };
}
