/**
 * Plugins' editor actions (Plugin API 2, PEN-364, PEN-361): the snapshot a plugin is shown of a
 * table or list, how its answer is checked, and how it is applied (one transaction, the app's
 * own rows and items moved).
 */
import { parseMarkdown, serializeMarkdown } from '@penmoss/core';
import { TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import {
  actionApplies,
  actionSnapshot,
  applyActionAnswer,
  runPluginAction,
  type ActionSnapshot,
} from '../src/extensions/plugin-actions';
import { loadCodec } from '../src/clipboard/markdown';
import { openEditor } from './support/editor';
import { markdownOf as clipboardMarkdown } from './support/clipboard';

function open(markdown: string) {
  const parsed = parseMarkdown(markdown) as unknown as { doc: { toJSON(): { content: [] } } };
  return openEditor(parsed.doc.toJSON().content);
}

function caretIn(collab: ReturnType<typeof open>, text: string) {
  const { state } = collab.editor.view;
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at === -1 && node.isText && node.text?.includes(text)) at = pos + node.text.indexOf(text);
  });
  if (at === -1) throw new Error(`no ${text}`);
  collab.editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, at + 1)));
}

const markdownOf = (collab: ReturnType<typeof open>) => clipboardMarkdown(collab);
/** Markdown as Penmoss writes it. */
const canon = (markdown: string) => serializeMarkdown(parseMarkdown(markdown));

async function run(collab: ReturnType<typeof open>, asked: ActionSnapshot, answer: unknown) {
  const result = await applyActionAnswer(collab.editor.state, asked, answer);
  if ('problem' in result) return result.problem;
  if (result.tr) collab.editor.view.dispatch(result.tr);
  return result.effects;
}

const TABLE = '| Item | Qty |\n| --- | ---: |\n| Pears | 3 |\n| **Apples** | 12 |\n| Figs | 30 |\n';

describe('table actions', () => {
  it('shows the table at the caret: header, alignment, rows, caret and formula', async () => {
    await loadCodec();
    const collab = open(`${TABLE}\n<!-- TBLFM: @>$2=sum(@I..@-1) -->\n`);
    caretIn(collab, 'Apples');
    expect(actionApplies(collab.editor.state, 'table')).toBe(true);
    expect(actionApplies(collab.editor.state, 'list')).toBe(false);
    const snapshot = await actionSnapshot(collab.editor.state, 'table');
    expect(snapshot).toEqual({
      scope: 'table',
      table: {
        header: ['Item', 'Qty'],
        align: [null, 'right'],
        rows: [
          { id: 'r1', cells: ['Pears', '3'] },
          { id: 'r2', cells: ['**Apples**', '12'] },
          { id: 'r3', cells: ['Figs', '30'] },
        ],
        cursor: { row: 1, column: 0 },
        formula: '<!-- TBLFM: @>$2=sum(@I..@-1) -->',
      },
    });
  });

  it('reorders rows with their marks, keeps the header, as one transaction', async () => {
    await loadCodec();
    const collab = open(TABLE);
    caretIn(collab, 'Apples');
    const asked = (await actionSnapshot(collab.editor.state, 'table'))!;
    if (asked.scope !== 'table') throw new Error('not a table');
    const rows = [...asked.table.rows].sort((a, b) => a.cells[0]!.localeCompare(b.cells[0]!));
    expect(await run(collab, asked, { table: { rows } })).toEqual({});
    expect(markdownOf(collab)).toBe(
      canon('| Item | Qty |\n| --- | ---: |\n| **Apples** | 12 |\n| Figs | 30 |\n| Pears | 3 |\n'),
    );
    // The caret went with its row.
    expect(collab.editor.state.selection.$from.parent.textContent).toBe('Apples');
  });

  it('changes cells and the formula line, and refuses a table that doesn’t fit', async () => {
    await loadCodec();
    const collab = open(TABLE);
    caretIn(collab, 'Figs');
    const asked = (await actionSnapshot(collab.editor.state, 'table'))!;
    if (asked.scope !== 'table') throw new Error('not a table');
    expect(await run(collab, asked, { table: { rows: asked.table.rows.slice(1) } })).toMatch(
      /doesn’t fit/,
    );
    expect(
      await run(collab, asked, {
        table: { rows: [{ id: 'r9', cells: ['a', 'b'] }, ...asked.table.rows.slice(1)] },
      }),
    ).toMatch(/doesn’t fit/);
    expect(await run(collab, asked, { table: { formula: 'not a formula' } })).toMatch(
      /doesn’t fit/,
    );
    const rows = asked.table.rows.map((row) =>
      row.id === 'r3' ? { ...row, cells: ['Figs', '*31*'] } : row,
    );
    await run(collab, asked, { table: { rows, formula: '<!-- TBLFM: $2=$2+1 -->' } });
    expect(markdownOf(collab)).toBe(
      canon(
        '| Item | Qty |\n| --- | ---: |\n| Pears | 3 |\n| **Apples** | 12 |\n| Figs | *31* |\n\n<!-- TBLFM: $2=$2+1 -->\n',
      ),
    );
  });

  it('refuses an answer to a table that changed while the plugin worked', async () => {
    await loadCodec();
    const collab = open(TABLE);
    caretIn(collab, 'Pears');
    const asked = (await actionSnapshot(collab.editor.state, 'table'))!;
    collab.editor.view.dispatch(collab.editor.state.tr.insertText('!'));
    expect(await run(collab, asked, { table: {} })).toMatch(/changed while it worked/);
  });

  it('applies an answer when only the caret moved meanwhile (a palette closing)', async () => {
    await loadCodec();
    const collab = open(TABLE);
    caretIn(collab, 'Pears');
    const asked = (await actionSnapshot(collab.editor.state, 'table'))!;
    caretIn(collab, 'Figs');
    const rows = asked.scope === 'table' ? [...asked.table.rows].reverse() : [];
    expect(await run(collab, asked, { table: { rows } })).toEqual({});
    expect(markdownOf(collab)).toContain('| Figs');
    expect(markdownOf(collab).indexOf('Figs')).toBeLessThan(markdownOf(collab).indexOf('Pears'));
  });
});

describe('running an action', () => {
  it('puts the caret back when it left the table while the plugin worked', async () => {
    await loadCodec();
    const collab = open(`Before\n\n${TABLE}`);
    caretIn(collab, 'Pears');
    const problem = await runPluginAction(collab.editor, 'table', (asked) => {
      // The palette closes and the note's focus lands outside the table.
      caretIn(collab, 'Before');
      const rows = asked.scope === 'table' ? [...asked.table.rows].reverse() : [];
      return Promise.resolve({ table: { rows } });
    });
    expect(problem).toBeNull();
    expect(markdownOf(collab).indexOf('Figs')).toBeLessThan(markdownOf(collab).indexOf('Pears'));
  });
});

const LIST =
  '- Groceries\n  - Apples\n  - Figs\n- Garden\n  - Prune roses\n  - [ ] Order seeds\n- Reading\n';

describe('list actions', () => {
  it('shows the whole outline with depths, ticks and the caret’s item', async () => {
    await loadCodec();
    const collab = open(LIST);
    caretIn(collab, 'Prune');
    const snapshot = await actionSnapshot(collab.editor.state, 'list');
    expect(snapshot).toMatchObject({
      scope: 'list',
      list: {
        cursor: 'i4',
        items: [
          { id: 'i0', depth: 0, text: 'Groceries', checked: null },
          { id: 'i1', depth: 1, text: 'Apples', checked: null },
          { id: 'i2', depth: 1, text: 'Figs', checked: null },
          { id: 'i3', depth: 0, text: 'Garden', checked: null },
          { id: 'i4', depth: 1, text: 'Prune roses', checked: null },
          { id: 'i5', depth: 1, text: 'Order seeds', checked: false },
          { id: 'i6', depth: 0, text: 'Reading', checked: null },
        ],
      },
    });
  });

  it('moves an item with its children above its sibling', async () => {
    await loadCodec();
    const collab = open(LIST);
    caretIn(collab, 'Garden');
    const asked = (await actionSnapshot(collab.editor.state, 'list'))!;
    if (asked.scope !== 'list') throw new Error('not a list');
    const ids = ['i3', 'i4', 'i5', 'i0', 'i1', 'i2', 'i6'];
    const items = ids.map((id) => {
      const item = asked.list.items.find((each) => each.id === id)!;
      return { id, depth: item.depth };
    });
    await run(collab, asked, { list: { items } });
    expect(markdownOf(collab)).toBe(
      canon(
        '- Garden\n  - Prune roses\n  - [ ] Order seeds\n- Groceries\n  - Apples\n  - Figs\n- Reading\n',
      ),
    );
    expect(collab.editor.state.selection.$from.parent.textContent).toBe('Garden');
  });

  it('refuses new, missing, repeated or orphaned items', async () => {
    await loadCodec();
    const collab = open(LIST);
    caretIn(collab, 'Figs');
    const asked = (await actionSnapshot(collab.editor.state, 'list'))!;
    if (asked.scope !== 'list') throw new Error('not a list');
    const same = asked.list.items.map(({ id, depth }) => ({ id, depth }));
    expect(await run(collab, asked, { list: { items: same.slice(1) } })).toMatch(/doesn’t fit/);
    expect(
      await run(collab, asked, { list: { items: [{ id: 'i0', depth: 1 }, ...same.slice(1)] } }),
    ).toMatch(/doesn’t fit/);
    expect(
      await run(collab, asked, { list: { items: [same[0], same[0], ...same.slice(2)] } }),
    ).toMatch(/doesn’t fit/);
    expect(await run(collab, asked, { list: { items: same } })).toEqual({});
    expect(markdownOf(collab)).toBe(canon(LIST));
  });

  it('passes on a request to zoom into an item', async () => {
    await loadCodec();
    const collab = open(LIST);
    caretIn(collab, 'Apples');
    const asked = (await actionSnapshot(collab.editor.state, 'list'))!;
    expect(await run(collab, asked, { focus: 'i1' })).toEqual({ focus: 'i1' });
    expect(await run(collab, asked, { focus: 3 })).toMatch(/can’t use/);
  });
});

describe('selection actions', () => {
  it('replaces the selected text with the answer’s inline markdown', async () => {
    await loadCodec();
    const collab = open('Due next friday please\n');
    const { state } = collab.editor.view;
    collab.editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, 5, 16)));
    const asked = (await actionSnapshot(collab.editor.state, 'selection'))!;
    expect(asked).toEqual({ scope: 'selection', selection: { text: 'next friday' } });
    await run(collab, asked, { selection: { text: '**25 Dec**' } });
    expect(markdownOf(collab)).toBe(canon('Due **25 Dec** please\n'));
  });

  it('inserts the answer at a bare caret, as Insert Today’s Date does', async () => {
    await loadCodec();
    const collab = open('Due  please\n');
    const { state } = collab.editor.view;
    collab.editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, 5)));
    expect(actionApplies(collab.editor.state, 'selection')).toBe(true);
    const asked = (await actionSnapshot(collab.editor.state, 'selection'))!;
    expect(asked).toEqual({ scope: 'selection', selection: { text: '' } });
    await run(collab, asked, { selection: { text: '2026-12-17' } });
    expect(markdownOf(collab)).toBe(canon('Due 2026-12-17 please\n'));
  });
});
