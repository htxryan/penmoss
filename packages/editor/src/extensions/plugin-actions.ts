/**
 * Plugins' editor actions (Plugin API 2, PEN-364, PEN-361): what a plugin is shown of the table,
 * the list or the selection at the caret, and how its answer is checked and applied.
 *
 * A plugin never touches the document. It gets a snapshot as plain data (cells and items as
 * inline markdown, each row and item with an id) and answers with a new one. A table answer may
 * reorder its rows, change cells' text, alignment and the formula line under it; a list answer
 * may only reorder and re-nest the items it was given. The app builds the result from its own
 * nodes, so moved rows and items keep their marks and comments, and applies it as one
 * transaction: one undo step.
 */
import { Fragment, Slice, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import {
  loadCodec,
  markdownToSlice,
  readyCodec,
  sliceToMarkdown,
  type Codec,
} from '../clipboard/markdown';
import { asOwnUndoStep } from './block-move';
import { BLOCK_MOVE_META, type BlockMoveMeta } from './comments';

type ActionScope = 'table' | 'list' | 'selection';
type Align = 'left' | 'center' | 'right';

interface TableSnapshot {
  readonly header: readonly string[];
  readonly align: readonly (Align | null)[];
  readonly rows: readonly { readonly id: string; readonly cells: readonly string[] }[];
  /** The caret's row (−1 in the header) and column. */
  readonly cursor: { readonly row: number; readonly column: number };
  /** The `<!-- TBLFM: … -->` line under the table, as written, or null. */
  readonly formula: string | null;
}

interface ListItemSnapshot {
  readonly id: string;
  readonly depth: number;
  /** The item's first line, as inline markdown. */
  readonly text: string;
  /** A task's tick, or null for a plain item. */
  readonly checked: boolean | null;
}

interface ListSnapshot {
  readonly items: readonly ListItemSnapshot[];
  /** The caret's item. */
  readonly cursor: string;
}

interface SelectionSnapshot {
  readonly text: string;
}

export type ActionSnapshot =
  | { readonly scope: 'table'; readonly table: TableSnapshot }
  | { readonly scope: 'list'; readonly list: ListSnapshot }
  | { readonly scope: 'selection'; readonly selection: SelectionSnapshot };

/** What an action asks of the editor besides an edit: zoom into a list item, or out. */
export interface ActionEffects {
  readonly focus?: string | null;
}

// ---------------------------------------------------------------------------
// Where the caret is.

/** The table around the caret: its position and node. */
function tableAt(state: EditorState): { pos: number; node: PMNode } | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    if (node.type.name === 'table') return { pos: $from.before(d), node };
  }
  return null;
}

const LIST_TYPES = new Set(['bulletList', 'orderedList', 'taskList']);
const ITEM_TYPES = new Set(['listItem', 'taskItem']);

/** The outermost list around the caret, so an outline's top-level items move too. */
function listAt(state: EditorState): { pos: number; node: PMNode } | null {
  const { $from } = state.selection;
  for (let d = 1; d <= $from.depth; d++) {
    const node = $from.node(d);
    if (LIST_TYPES.has(node.type.name)) return { pos: $from.before(d), node };
  }
  return null;
}

/** Whether an action of `scope` applies where the caret is. */
export function actionApplies(state: EditorState, scope: ActionScope): boolean {
  if (scope === 'table') return tableAt(state) !== null;
  if (scope === 'list') return listAt(state) !== null;
  // The selected words, or the caret, in one line of text (not code): an action may insert.
  const { $from, $to } = state.selection;
  return $from.sameParent($to) && $from.parent.isTextblock && !$from.parent.type.spec.code;
}

// ---------------------------------------------------------------------------
// Inline markdown both ways.

function inlineMarkdown(content: Fragment, schema: Schema, codec: Codec): string {
  if (content.size === 0) return '';
  const slice = new Slice(Fragment.from(schema.nodes['paragraph']!.create(null, content)), 1, 1);
  return sliceToMarkdown(slice, codec).replace(/\n+$/, '');
}

/** Inline content from inline markdown: the first paragraph's, or the text when it isn't one. */
function inlineContent(markdown: string, schema: Schema, codec: Codec): Fragment {
  if (!markdown) return Fragment.empty;
  const slice = markdownToSlice(markdown, schema, codec);
  const first = slice.content.firstChild;
  if (slice.content.childCount === 1 && first?.isTextblock) return first.content;
  return Fragment.from(schema.text(markdown));
}

async function codecNow(): Promise<Codec> {
  return readyCodec() ?? loadCodec();
}

// ---------------------------------------------------------------------------
// Snapshots.

/** The snapshot of `scope` at the caret, or null when the caret isn't in one. */
export async function actionSnapshot(
  state: EditorState,
  scope: ActionScope,
): Promise<ActionSnapshot | null> {
  const codec = await codecNow();
  if (scope === 'table') {
    const table = tableSnapshot(state, codec);
    return table ? { scope, table: table.snapshot } : null;
  }
  if (scope === 'list') {
    const list = listSnapshot(state, codec);
    return list ? { scope, list: list.snapshot } : null;
  }
  if (!actionApplies(state, 'selection')) return null;
  const { from, to } = state.selection;
  return { scope, selection: { text: state.doc.textBetween(from, to, '\n') } };
}

/** A snapshot without its caret, to tell whether the note changed under an action. */
function contentOf(snapshot: ActionSnapshot): string {
  if (snapshot.scope === 'table') return JSON.stringify({ ...snapshot.table, cursor: null });
  if (snapshot.scope === 'list') return JSON.stringify({ ...snapshot.list, cursor: null });
  return JSON.stringify(snapshot.selection);
}

const FORMULA = /^<!--\s*TBLFM:/;

function tableSnapshot(
  state: EditorState,
  codec: Codec,
): { snapshot: TableSnapshot; pos: number; node: PMNode } | null {
  const found = tableAt(state);
  if (!found) return null;
  const { pos, node } = found;
  const schema = state.schema;
  const headerRow = node.firstChild;
  const hasHeader = headerRow?.firstChild?.type.name === 'tableHeader';
  const header: string[] = [];
  const align: (Align | null)[] = [];
  headerRow?.forEach((cell) => {
    header.push(hasHeader ? inlineMarkdown(cell.content, schema, codec) : '');
    align.push((cell.attrs['align'] as Align | null) ?? null);
  });
  const rows: { id: string; cells: string[] }[] = [];
  node.forEach((row, _offset, index) => {
    if (index === 0 && hasHeader) return;
    const cells: string[] = [];
    row.forEach((cell) => cells.push(inlineMarkdown(cell.content, schema, codec)));
    rows.push({ id: `r${index}`, cells });
  });
  const { $from } = state.selection;
  let row = -1;
  let column = 0;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === 'tableRow') {
      const rowIndex = $from.index(d - 1);
      row = hasHeader ? rowIndex - 1 : rowIndex;
      column = $from.index(d);
      break;
    }
  }
  const after = state.doc.nodeAt(pos + node.nodeSize);
  const formula =
    after?.type.name === 'rawMarkdown' && FORMULA.test(after.textContent)
      ? after.textContent
      : null;
  return { snapshot: { header, align, rows, cursor: { row, column }, formula }, pos, node };
}

interface FlatItem {
  readonly id: string;
  readonly depth: number;
  readonly node: PMNode;
  /** Where the item starts in the document. */
  readonly pos: number;
  /** The list it was in (its type and attributes are kept when it is rebuilt). */
  readonly list: PMNode;
}

function flatten(list: PMNode, listPos: number): FlatItem[] {
  const out: FlatItem[] = [];
  const walk = (node: PMNode, pos: number, depth: number) => {
    node.forEach((item, offset) => {
      const itemPos = pos + 1 + offset;
      if (!ITEM_TYPES.has(item.type.name)) return;
      out.push({ id: `i${out.length}`, depth, node: item, pos: itemPos, list: node });
      item.forEach((child, childOffset) => {
        if (LIST_TYPES.has(child.type.name)) walk(child, itemPos + 1 + childOffset, depth + 1);
      });
    });
  };
  walk(list, listPos, 0);
  return out;
}

function listSnapshot(
  state: EditorState,
  codec: Codec,
): { snapshot: ListSnapshot; pos: number; node: PMNode; items: FlatItem[] } | null {
  const found = listAt(state);
  if (!found) return null;
  const items = flatten(found.node, found.pos);
  const caret = state.selection.from;
  // The innermost item holding the caret: the last whose own range holds it.
  let cursor = items[0]?.id ?? 'i0';
  for (const item of items)
    if (caret > item.pos && caret < item.pos + item.node.nodeSize) cursor = item.id;
  const schema = state.schema;
  return {
    snapshot: {
      items: items.map((item) => {
        const first = item.node.firstChild;
        return {
          id: item.id,
          depth: item.depth,
          text: first?.isTextblock ? inlineMarkdown(first.content, schema, codec) : '',
          checked: item.node.type.name === 'taskItem' ? item.node.attrs['checked'] === true : null,
        };
      }),
      cursor,
    },
    pos: found.pos,
    node: found.node,
    items,
  };
}

// ---------------------------------------------------------------------------
// Answers: checked, then applied.

/** Why an answer can't be applied, in words for the toast; or null when it can. */
export type ActionProblem = string;

const isString = (value: unknown): value is string => typeof value === 'string';

/**
 * Applies a plugin's answer to `scope` at the caret: a transaction to dispatch (null when
 * nothing changes), its effects, or the problem that stopped it. The snapshot it answers is
 * taken again: if the document changed under it, the answer is refused.
 */
export async function applyActionAnswer(
  state: EditorState,
  asked: ActionSnapshot,
  answer: unknown,
): Promise<
  | { readonly tr: Transaction | null; readonly effects: ActionEffects }
  | { readonly problem: ActionProblem }
> {
  const codec = await codecNow();
  if (answer === null || answer === undefined) return { tr: null, effects: {} };
  if (typeof answer !== 'object' || Array.isArray(answer))
    return { problem: 'It answered with something Penmoss can’t use.' };
  const record = answer as Record<string, unknown>;
  const effects: { focus?: string | null } = {};
  if (Object.hasOwn(record, 'focus')) {
    if (record['focus'] !== null && !isString(record['focus']))
      return { problem: 'It answered with something Penmoss can’t use.' };
    effects.focus = record['focus'];
  }
  // The caret may have moved meanwhile (a palette closing gives the note its focus back): what
  // must be as it was is the table, the list or the selected words the plugin answered for.
  const now = await actionSnapshot(state, asked.scope);
  if (!now || contentOf(now) !== contentOf(asked)) {
    return { problem: 'The note changed while it worked. Try again.' };
  }
  if (asked.scope === 'table' && record['table'] !== undefined) {
    return tableAnswer(state, codec, record['table'], effects);
  }
  if (asked.scope === 'list' && record['list'] !== undefined) {
    return listAnswer(state, codec, record['list'], effects);
  }
  if (asked.scope === 'selection' && record['selection'] !== undefined) {
    const selection = record['selection'] as Record<string, unknown> | null;
    if (!selection || !isString(selection['text']) || selection['text'].length > 10_000)
      return { problem: 'It answered with something Penmoss can’t use.' };
    const { from, to } = state.selection;
    const content = inlineContent(selection['text'], state.schema, codec);
    const tr = state.tr.replaceWith(from, to, content);
    tr.setSelection(TextSelection.create(tr.doc, from + content.size));
    return { tr, effects };
  }
  return { tr: null, effects };
}

function tableAnswer(
  state: EditorState,
  codec: Codec,
  raw: unknown,
  effects: ActionEffects,
): { tr: Transaction | null; effects: ActionEffects } | { problem: ActionProblem } {
  const found = tableSnapshot(state, codec)!;
  const wrong = { problem: 'Its new table doesn’t fit this one.' };
  if (!raw || typeof raw !== 'object') return wrong;
  const answer = raw as Record<string, unknown>;
  const before = found.snapshot;
  const columns = before.header.length;
  const header = answer['header'] ?? before.header;
  const align = answer['align'] ?? before.align;
  const rows = answer['rows'] ?? before.rows;
  const formula = Object.hasOwn(answer, 'formula') ? answer['formula'] : before.formula;
  if (
    !Array.isArray(header) ||
    header.length !== columns ||
    !header.every(isString) ||
    !Array.isArray(align) ||
    align.length !== columns ||
    !align.every((a) => a === null || a === 'left' || a === 'center' || a === 'right') ||
    !Array.isArray(rows) ||
    rows.length !== before.rows.length ||
    (formula !== null && (!isString(formula) || !FORMULA.test(formula) || formula.includes('\n')))
  )
    return wrong;
  const byId = new Map(before.rows.map((row, i) => [row.id, { row, index: i }]));
  const seen = new Set<string>();
  for (const row of rows as unknown[]) {
    const r = row as Record<string, unknown> | null;
    if (!r || !isString(r['id']) || !byId.has(r['id']) || seen.has(r['id'])) return wrong;
    if (!Array.isArray(r['cells']) || r['cells'].length !== columns || !r['cells'].every(isString))
      return wrong;
    if (r['cells'].some((cell) => cell.length > 10_000 || cell.includes('\n'))) return wrong;
    seen.add(r['id']);
  }

  const schema = state.schema;
  const table = found.node;
  const hasHeader = table.firstChild?.firstChild?.type.name === 'tableHeader';
  const moves: BlockMoveMeta[] = [];
  const newRows: PMNode[] = [];
  // Positions in the new table, to carry each kept row's or cell's threads.
  let at = found.pos + 1;
  const keep = (node: PMNode, oldPos: number) => {
    moves.push({ from: oldPos, end: oldPos + node.nodeSize, at });
  };
  const cellOf = (cell: PMNode, text: string, column: number, old: string) => {
    const attrs = { ...cell.attrs, align: (align as (Align | null)[])[column] ?? null };
    if (text === old) return cell.type.create(attrs, cell.content, cell.marks);
    return cell.type.create(attrs, inlineContent(text, schema, codec));
  };
  const rowPos: number[] = [];
  table.forEach((_row, offset) => rowPos.push(found.pos + 1 + offset));
  const build = (
    rowNode: PMNode,
    oldPos: number,
    texts: readonly string[],
    olds: readonly string[],
  ) => {
    const cells: PMNode[] = [];
    let cellAt = at + 1;
    let cellOld = oldPos + 1;
    rowNode.forEach((cell, _o, column) => {
      const made = cellOf(cell, texts[column]!, column, olds[column]!);
      if (texts[column] === olds[column])
        moves.push({ from: cellOld, end: cellOld + cell.nodeSize, at: cellAt });
      cells.push(made);
      cellAt += made.nodeSize;
      cellOld += cell.nodeSize;
    });
    const made = rowNode.type.create(rowNode.attrs, cells, rowNode.marks);
    if (texts.every((t, i) => t === olds[i])) keep(rowNode, oldPos);
    at += made.nodeSize;
    newRows.push(made);
  };
  if (hasHeader) build(table.child(0), rowPos[0]!, header, before.header);
  for (const row of rows as { id: string; cells: string[] }[]) {
    const { row: old, index } = byId.get(row.id)!;
    const childIndex = index + (hasHeader ? 1 : 0);
    build(table.child(childIndex), rowPos[childIndex]!, row.cells, old.cells);
  }
  const newTable = table.type.create(table.attrs, newRows, table.marks);
  const tr = state.tr;
  const end = found.pos + table.nodeSize;
  if (newTable.eq(table) && formula === before.formula) return { tr: null, effects };
  // The formula line first: it is after the table, so the table's positions stay put.
  const after = state.doc.nodeAt(end);
  if (formula !== before.formula) {
    const raw = schema.nodes['rawMarkdown'];
    if (before.formula !== null && after) {
      if (formula === null) tr.delete(end, end + after.nodeSize);
      else if (raw)
        tr.replaceWith(end, end + after.nodeSize, raw.create(null, schema.text(formula)));
    } else if (formula !== null && raw) {
      tr.insert(end, raw.create(null, schema.text(formula)));
    }
  }
  if (!newTable.eq(table)) {
    tr.replaceWith(found.pos, end, newTable);
    tr.setMeta(BLOCK_MOVE_META, moves);
    // The caret stays in the same column of the row it was in, wherever that row went.
    const caretRow = before.cursor.row;
    const wanted =
      caretRow === -1
        ? 0
        : (rows as { id: string }[]).findIndex((r) => r.id === before.rows[caretRow]?.id) +
          (hasHeader ? 1 : 0);
    let pos = found.pos + 1;
    for (let i = 0; i < Math.max(0, wanted); i++) pos += newTable.child(i).nodeSize;
    const rowNode = newTable.child(Math.max(0, wanted));
    pos += 1;
    for (let c = 0; c < Math.min(before.cursor.column, rowNode.childCount - 1); c++)
      pos += rowNode.child(c).nodeSize;
    tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
  }
  return { tr, effects };
}

function listAnswer(
  state: EditorState,
  codec: Codec,
  raw: unknown,
  effects: ActionEffects,
): { tr: Transaction | null; effects: ActionEffects } | { problem: ActionProblem } {
  const found = listSnapshot(state, codec)!;
  const wrong = { problem: 'Its new list doesn’t fit this one.' };
  const answer = raw as Record<string, unknown> | null;
  const items = answer?.['items'];
  if (!Array.isArray(items) || items.length !== found.items.length) return wrong;
  const byId = new Map(found.items.map((item) => [item.id, item]));
  const seen = new Set<string>();
  let previous = -1;
  for (const each of items as unknown[]) {
    const item = each as Record<string, unknown> | null;
    const depth = item?.['depth'];
    if (
      !item ||
      !isString(item['id']) ||
      !byId.has(item['id']) ||
      seen.has(item['id']) ||
      typeof depth !== 'number' ||
      !Number.isInteger(depth) ||
      depth < 0 ||
      depth > previous + 1
    )
      return wrong;
    seen.add(item['id']);
    previous = depth;
  }
  const order = (items as { id: string; depth: number }[]).map((each) => ({
    flat: byId.get(each.id)!,
    depth: each.depth,
  }));
  if (order.every((each, i) => each.flat === found.items[i] && each.depth === each.flat.depth))
    return { tr: null, effects };

  // Each item's own content (everything but its nested lists), then its children rebuilt.
  const own = (item: PMNode) => {
    const parts: PMNode[] = [];
    item.forEach((child) => {
      if (!LIST_TYPES.has(child.type.name)) parts.push(child);
    });
    return parts;
  };
  let index = 0;
  const level = (depth: number): PMNode[] => {
    // Consecutive items at `depth`, each with its deeper items under it, grouped by list type.
    const groups: { list: PMNode; items: PMNode[] }[] = [];
    while (index < order.length && order[index]!.depth === depth) {
      const { flat } = order[index]!;
      index += 1;
      const children = index < order.length && order[index]!.depth > depth ? level(depth + 1) : [];
      const item = flat.node.type.create(
        flat.node.attrs,
        [...own(flat.node), ...children],
        flat.node.marks,
      );
      const last = groups[groups.length - 1];
      if (last && last.list.type === flat.list.type) last.items.push(item);
      else groups.push({ list: flat.list, items: [item] });
    }
    return groups.map((group) =>
      group.list.type.create(group.list.attrs, group.items, group.list.marks),
    );
  };
  const lists = level(0);
  const tr = state.tr.replaceWith(found.pos, found.pos + found.node.nodeSize, lists);
  // Each item's own first block goes where it went (its threads too), and the caret with it.
  const moves: BlockMoveMeta[] = [];
  const caretItem = found.items.find((item) => item.id === found.snapshot.cursor);
  let caret: number | null = null;
  // The new items in document order are the answer's order: where each one starts now.
  const placed = new Map<FlatItem, number>();
  let k = 0;
  const visit = (node: PMNode, pos: number) => {
    if (ITEM_TYPES.has(node.type.name)) placed.set(order[k++]!.flat, pos);
    node.forEach((child, offset) => {
      if (LIST_TYPES.has(child.type.name) || ITEM_TYPES.has(child.type.name))
        visit(child, pos + 1 + offset);
    });
  };
  let start = found.pos;
  for (const list of lists) {
    visit(list, start);
    start += list.nodeSize;
  }
  for (const { flat } of order) {
    const newPos = placed.get(flat);
    if (newPos === undefined) continue;
    const first = flat.node.firstChild;
    if (first && !LIST_TYPES.has(first.type.name))
      moves.push({ from: flat.pos + 1, end: flat.pos + 1 + first.nodeSize, at: newPos + 1 });
    if (flat === caretItem) {
      const offset = state.selection.from - (flat.pos + 1);
      caret = first && offset >= 0 && offset <= first.nodeSize ? newPos + 1 + offset : newPos + 2;
    }
  }
  tr.setMeta(BLOCK_MOVE_META, moves);
  if (caret !== null)
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(caret, tr.doc.content.size))));
  // A focus names an item of the snapshot; in the new list it is where the answer put it.
  if (typeof effects.focus !== 'string') return { tr, effects };
  const at = order.findIndex((each) => each.flat.id === effects.focus);
  return { tr, effects: at < 0 ? {} : { focus: `i${at}` } };
}

/** Where a list item of the snapshot is now (its position), for Zoom In; null when gone. */
function listItemPos(state: EditorState, id: string): number | null {
  const found = listAt(state);
  if (!found) return null;
  return flatten(found.node, found.pos).find((item) => item.id === id)?.pos ?? null;
}

/**
 * Runs a plugin's action on the note at the caret, as the Mac and the phone both do: its scope's
 * snapshot, the plugin's answer (`ask`), checked and applied as one undo step, then its zoom.
 * Resolves with what went wrong, in words, or null when it ran (or had nothing to act on).
 */
export async function runPluginAction(
  editor: {
    readonly state: EditorState;
    readonly view: EditorView;
    readonly isDestroyed: boolean;
    readonly commands: { zoomOut(): boolean; zoomIntoItem(pos?: number): boolean };
  },
  scope: ActionScope,
  ask: (snapshot: ActionSnapshot) => Promise<unknown>,
): Promise<string | null> {
  const askedState = editor.state;
  const asked = await actionSnapshot(askedState, scope);
  if (!asked) return null;
  let answer: unknown;
  try {
    answer = await ask(asked);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  if (editor.isDestroyed) return null;
  // A palette closing, or a click while it worked, can move the caret out of what the plugin
  // answered for. When the note itself is as it was, the caret goes back to where it was asked.
  const { state } = editor;
  if (state.doc.eq(askedState.doc) && !state.selection.eq(askedState.selection)) {
    editor.view.dispatch(
      state.tr.setSelection(Selection.fromJSON(state.doc, askedState.selection.toJSON())),
    );
  }
  const result = await applyActionAnswer(editor.state, asked, answer);
  if ('problem' in result) return result.problem;
  const tr = result.tr;
  if (tr) asOwnUndoStep(editor.view, () => editor.view.dispatch(tr.scrollIntoView()));
  const focus = result.effects.focus;
  if (focus === null) editor.commands.zoomOut();
  else if (focus !== undefined) {
    // The item is found in the note as it is now, after the answer's change.
    const pos = listItemPos(editor.state, focus);
    if (pos !== null) editor.commands.zoomIntoItem(pos);
  }
  return null;
}
