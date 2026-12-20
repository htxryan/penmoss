/**
 * Table editing (PEN-364): Enter to the cell below, Shift+Enter's line break, moving rows and
 * columns from the toolbar and by their grips, column alignment through the markdown codec, and
 * column widths kept on this device.
 */
import { parseMarkdown, serializeMarkdown } from '@penmoss/core';
import { schema as coreSchema } from '@penmoss/core/schema';
import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { EDITOR_COMMANDS } from '../src/commands';
import { memoryTableWidths, storedTableWidths, tableKeys } from '../src/extensions/table-widths';
import { openEditor, paragraph, press, select, startOf, type } from './support/editor';

type Collab = ReturnType<typeof openEditor>;

const blocksOf = (markdown: string) =>
  (parseMarkdown(markdown).doc.toJSON() as JSONContent).content ?? [];

const markdownOf = (collab: Collab) =>
  serializeMarkdown({ frontmatter: null, doc: coreSchema.nodeFromJSON(collab.editor.getJSON()) });

const button = (collab: Collab, name: string) =>
  collab.editor.view.dom.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;

const TABLE =
  '| Bed | Crop |\n| - | - |\n| North | Tomatoes |\n| South | Beans |\n| Pots | Herbs |\n';

/** Puts the caret at the end of the cell at (row, column) of the first table. */
function selectCell(collab: Collab, row: number, column: number) {
  const { view } = collab.editor;
  const tablePos = startOf(view, 'table') - 1;
  const table = view.state.doc.nodeAt(tablePos)!;
  let pos = tablePos + 1;
  for (let r = 0; r < row; r += 1) pos += table.child(r).nodeSize;
  pos += 1;
  for (let c = 0; c < column; c += 1) pos += table.child(row).child(c).nodeSize;
  select(view, pos + table.child(row).child(column).nodeSize - 1);
}

/** The cell holding the caret, as (row, column) and its text. */
function caret(collab: Collab): string {
  const { $head } = collab.editor.state.selection;
  return $head.parent.textContent;
}

/** Each row's cells' text. */
function rows(collab: Collab): string[][] {
  const out: string[][] = [];
  collab.editor.state.doc.descendants((node) => {
    if (node.type.name !== 'tableRow') return true;
    const row: string[] = [];
    node.forEach((cell) => row.push(cell.textContent));
    out.push(row);
    return false;
  });
  return out;
}

describe('Enter in a table (PEN-364)', () => {
  it('goes to the cell below, and from the last row adds one', () => {
    const collab = openEditor(blocksOf(TABLE));
    const { view } = collab.editor;
    selectCell(collab, 1, 1);
    press(view, 'Enter');
    expect(caret(collab)).toBe('Beans');
    selectCell(collab, 3, 1);
    press(view, 'Enter');
    expect(rows(collab)).toHaveLength(5);
    type(view, 'Basil');
    expect(rows(collab)[4]).toEqual(['', 'Basil']);
    expect(markdownOf(collab)).toContain('| | Basil |');
  });

  it('breaks the line with Shift+Enter, written as <br>', () => {
    const collab = openEditor(blocksOf(TABLE));
    const { view } = collab.editor;
    selectCell(collab, 1, 1);
    press(view, 'Enter', { shiftKey: true });
    type(view, 'Sungold');
    expect(rows(collab)).toHaveLength(4);
    expect(markdownOf(collab)).toContain('| North | Tomatoes<br>Sungold |');
  });
});

describe('moving rows and columns (PEN-364)', () => {
  it('moves a body row up and down from the toolbar, never above the header', () => {
    const collab = openEditor(blocksOf(TABLE));
    selectCell(collab, 2, 0);
    button(collab, 'Move Row Up').click();
    expect(rows(collab).map((row) => row[0])).toEqual(['Bed', 'South', 'North', 'Pots']);
    // The caret went with it, so the row can go on moving.
    expect(caret(collab)).toBe('South');
    expect(button(collab, 'Move Row Up').disabled).toBe(true);
    button(collab, 'Move Row Down').click();
    button(collab, 'Move Row Down').click();
    expect(rows(collab).map((row) => row[0])).toEqual(['Bed', 'North', 'Pots', 'South']);
    expect(button(collab, 'Move Row Down').disabled).toBe(true);
    // The header row has no moves.
    selectCell(collab, 0, 0);
    expect(button(collab, 'Move Row Up').disabled).toBe(true);
    expect(button(collab, 'Move Row Down').disabled).toBe(true);
    // Each move is one undo step.
    EDITOR_COMMANDS.find((each) => each.id === 'editor.undo')!.run({ editor: collab.editor });
    expect(rows(collab).map((row) => row[0])).toEqual(['Bed', 'North', 'South', 'Pots']);
  });

  it('moves a column with its header and alignment', () => {
    const collab = openEditor(blocksOf('| a | b | c |\n| :- | -: | - |\n| 1 | 2 | 3 |\n'));
    selectCell(collab, 1, 1);
    button(collab, 'Move Column Left').click();
    expect(rows(collab)).toEqual([
      ['b', 'a', 'c'],
      ['2', '1', '3'],
    ]);
    expect(markdownOf(collab)).toBe('| b | a | c |\n| -: | :- | - |\n| 2 | 1 | 3 |\n');
    expect(button(collab, 'Move Column Left').disabled).toBe(true);
    button(collab, 'Move Column Right').click();
    button(collab, 'Move Column Right').click();
    expect(rows(collab)[0]).toEqual(['a', 'c', 'b']);
    expect(button(collab, 'Move Column Right').disabled).toBe(true);
  });

  it('shows grips only while the selection is in the table', () => {
    const collab = openEditor([paragraph('before'), ...blocksOf(TABLE)]);
    const { view } = collab.editor;
    select(view, 2);
    expect(view.dom.querySelectorAll('.pm-table-grip')).toHaveLength(0);
    selectCell(collab, 1, 0);
    // Three body rows, two columns, two column edges.
    expect(view.dom.querySelectorAll('.pm-table-grip-row')).toHaveLength(3);
    const grips = [...view.dom.querySelectorAll<HTMLElement>('.pm-table-grip')];
    expect(grips.every((grip) => grip.dataset['event']?.startsWith('editor.table.'))).toBe(true);
    select(view, 2);
    expect(view.dom.querySelectorAll('.pm-table-grip')).toHaveLength(0);
  });
});

describe('column alignment (PEN-364)', () => {
  it('aligns the column, shows which is on, and is saved as GFM alignment', () => {
    const collab = openEditor(blocksOf(TABLE));
    selectCell(collab, 2, 1);
    button(collab, 'Align Right').click();
    expect(button(collab, 'Align Right').getAttribute('aria-pressed')).toBe('true');
    expect(button(collab, 'Align Left').getAttribute('aria-pressed')).toBe('false');
    expect(markdownOf(collab)).toContain('| - | -: |');
    const cell = collab.editor.view.dom.querySelectorAll('td')[1] as HTMLElement;
    expect(cell.style.textAlign).toBe('right');
    button(collab, 'Align Centre').click();
    expect(markdownOf(collab)).toContain('| - | :-: |');
    // Again takes it off.
    button(collab, 'Align Centre').click();
    expect(markdownOf(collab)).toContain('| - | - |');
    // A row added from Enter's last row is aligned as its column.
    button(collab, 'Align Right').click();
    selectCell(collab, 3, 1);
    press(collab.editor.view, 'Enter');
    const added = collab.editor.state.doc.nodeAt(
      startOf(collab.editor.view, 'table') - 1,
    )!.lastChild!;
    expect(added.child(1).attrs['align']).toBe('right');
  });
});

describe('column widths (PEN-364)', () => {
  it('keys each table by its header and its place among equals', () => {
    const collab = openEditor([...blocksOf(TABLE), paragraph('x'), ...blocksOf(TABLE)]);
    expect([...tableKeys(collab.editor.state.doc).values()]).toEqual([
      '#t|Bed|Crop|0',
      '#t|Bed|Crop|1',
    ]);
  });

  it('draws the widths this device keeps for the table, and none in the note', () => {
    const widths = memoryTableWidths();
    widths.set('#t|Bed|Crop|0', [180, null]);
    const collab = openEditor(blocksOf(TABLE), { tableWidths: widths });
    const cols = [...collab.editor.view.dom.querySelectorAll<HTMLElement>('col')];
    expect(cols.map((col) => col.style.width)).toEqual(['180px', '']);
    const table = collab.editor.view.dom.querySelector<HTMLElement>('table')!;
    expect(table.style.tableLayout).toBe('fixed');
    expect(markdownOf(collab)).toBe(TABLE);
  });

  it('keeps widths per note in storage, newest last, and forgets them when reset', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    };
    const widths = storedTableWidths('n1', storage);
    widths.set('#t|a|0', [120, 10]);
    // Read again by another page: clamped to the narrowest a column can be.
    expect(storedTableWidths('n1', storage).get('#t|a|0')).toEqual([120, 48]);
    widths.set('#t|a|0', [null, null]);
    expect(store.size).toBe(0);
    // Storage that throws keeps them for the page.
    const broken = storedTableWidths('n2', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => undefined,
    });
    broken.set('#t|a|0', [200]);
    expect(broken.get('#t|a|0')).toEqual([200]);
  });
});
