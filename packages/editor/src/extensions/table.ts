/**
 * GFM tables (T11): TipTap's table nodes with core's model (inline-only
 * cells, A9), a row and column toolbar, Tab/Shift-Tab between cells
 * (TipTap's keymap: Tab in the last cell adds a row), a `| a | b |` + Enter
 * shortcut, and one header row, as GFM requires. PEN-364 adds Enter to the
 * cell below, moving rows and columns (the toolbar, and grips to drag),
 * column alignment, and column widths kept on this device.
 */
import { Extension, InputRule } from '@tiptap/core';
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
import { TableMap } from '@tiptap/pm/tables';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { changedNodes } from './changes';
import { breakInTableCell, enterInTableCell, tableAt } from './table-edit';
import { TableView, tableViews } from './table-view';
import { memoryTableWidths, type TableWidths } from './table-widths';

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
