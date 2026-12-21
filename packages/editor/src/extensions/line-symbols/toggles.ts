/**
 * Line symbol toggle commands (A740, A744, A1632, A1678, A1679): selects eligible lines,
 * inspects active slots, toggles glyphs/strikethrough/lists/checkboxes in one undo step, and
 * ticks margin checkboxes.
 */
import {
  checkboxEdits,
  runBox,
  symbolEdits,
  symbolRun,
  type BoxState,
  type LineSymbol,
  type SymbolKind,
  type SymbolRun,
  type TextEdit,
} from '@penmoss/core/line-symbols';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { asOwnUndoStep, dispatchMove } from '../block-move';
import {
  NO_SYMBOLS,
  leadingText,
  lineSymbolsOf,
  readDOMSelection,
  symbolLine,
} from './decorations';

/** The textblocks a toggle acts on: every line in the selection that may carry symbols. */
function symbolLines(state: EditorState): Array<{ pos: number; node: PMNode }> {
  const { selection, doc } = state;
  const lines: Array<{ pos: number; node: PMNode }> = [];
  const take = (node: PMNode, pos: number) => {
    if (node.isTextblock && symbolLine(doc.resolve(pos + 1))) lines.push({ pos, node });
  };
  if (selection instanceof NodeSelection && !selection.node.isInline) {
    const { node, from } = selection;
    if (node.isTextblock) take(node, from);
    else
      node.descendants((child, offset) => {
        if (NO_SYMBOLS.has(child.type.name)) return false;
        if (child.isTextblock) take(child, from + 1 + offset);
        return !child.isTextblock;
      });
    return lines;
  }
  for (const range of selection.ranges) {
    const { $from, $to } = range;
    doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (NO_SYMBOLS.has(node.type.name)) return false;
      if (!node.isTextblock) return true;
      // A selection that ends at the very start of a line (a triple click, ⇧↓ to the next
      // line) leaves that line out, as other editors do (T44 review).
      if ($to.pos > $from.pos && pos + 1 === $to.pos && $to.parentOffset === 0) return false;
      take(node, pos);
      return false;
    });
  }
  return lines;
}

/**
 * What list item a line is (A1632): its nearest item's kind, whether a checklist item is ticked,
 * and where that item starts (-1 for none).
 */
interface ListLine {
  readonly kind: SymbolKind | null;
  readonly checked: boolean;
  readonly item: number;
}

function listLineAt(state: EditorState, pos: number): ListLine {
  const $pos = state.doc.resolve(pos + 1);
  for (let depth = $pos.depth - 1; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === 'taskItem')
      return {
        kind: 'checkbox',
        checked: node.attrs['checked'] === true,
        item: $pos.before(depth),
      };
    if (node.type.name === 'listItem') {
      const list = $pos.node(depth - 1).type.name;
      const kind = list === 'orderedList' ? 'ordered' : list === 'bulletList' ? 'bullet' : null;
      return { kind, checked: false, item: $pos.before(depth) };
    }
  }
  return { kind: null, checked: false, item: -1 };
}

/**
 * A line's Checkbox (A1632, A1678): a checklist item's (`task`), or one in its run (`text`: on
 * a bulleted or numbered item, a heading, a cell, or a line already holding `☐`), or none on a
 * plain line, which the Checkbox makes a checklist item (`plain`).
 */
interface BoxLine {
  readonly pos: number;
  readonly node: PMNode;
  readonly form: 'task' | 'text' | 'plain';
  readonly box: BoxState;
  /** Where its checklist item starts (`task`). */
  readonly item: number;
  readonly text: string;
  readonly run: SymbolRun;
}

function boxLines(state: EditorState, symbols: readonly LineSymbol[]): BoxLine[] {
  return symbolLines(state).map(({ pos, node }) => {
    const line = listLineAt(state, pos);
    const text = leadingText(node);
    const run = symbolRun(text, symbols);
    if (line.kind === 'checkbox') {
      const box = line.checked ? 'ticked' : 'unticked';
      return { pos, node, form: 'task', box, item: line.item, text, run };
    }
    const box = runBox(run, symbols);
    const plain = box === 'none' && line.kind === null && node.type.name === 'paragraph';
    return { pos, node, form: plain ? 'plain' : 'text', box, item: -1, text, run };
  });
}

/** The symbol slots every line in the selection has (the picker's ticks, the phone's sheet). */
export function activeSymbols(state: EditorState): number[] {
  const lines = symbolLines(state);
  const symbols = lineSymbolsOf(state);
  if (lines.length === 0) return [];
  const runs = lines.map(({ node }) => symbolRun(leadingText(node), symbols));
  // A list item slot is ticked when every line is that kind of item (A1632); the Checkbox when
  // every line has a box, as a checklist item or in its run (A1678).
  const items = lines.map(({ pos }) => listLineAt(state, pos).kind);
  return symbols
    .map((_, index) => index)
    .filter((index) => {
      const kind = symbols[index]!.kind;
      if (kind === 'checkbox')
        return items.every(
          (item, line) => item === 'checkbox' || runBox(runs[line]!, symbols) !== 'none',
        );
      if (kind === 'bullet' || kind === 'ordered') return items.every((item) => item === kind);
      return runs.every((run) => run.tokens.some((token) => token.index === index));
    });
}

/** Applies a line's text edits (descending, from `symbolEdits` or `checkboxEdits`) at `start`. */
function applyEdits(tr: Transaction, start: number, edits: readonly TextEdit[]): void {
  for (const edit of edits) {
    if (edit.insert)
      tr.replaceWith(start + edit.from, start + edit.to, tr.doc.type.schema.text(edit.insert));
    else tr.delete(start + edit.from, start + edit.to);
  }
}

/**
 * The Checkbox's step on the selection's lines (A1632, A1678): when any line has no box, each
 * such line gets an unticked one; else when any is unticked, every box is ticked; else every box
 * goes. A box stacks with the line's symbols and leaves its list alone: a bulleted or numbered
 * item, a heading or a cell takes `☐` or `☑` in its run, keeping its bullet or number, and no
 * other item changes. A plain line becomes a GFM checklist item, and a checklist item's box is
 * the item's own (ticked in place, or the item made a plain line again).
 */
function toggleCheckbox(editor: Editor): boolean {
  const { state } = editor;
  const symbols = lineSymbolsOf(state);
  const index = symbols.findIndex((symbol) => symbol.kind === 'checkbox');
  const lines = boxLines(state, symbols);
  if (lines.length === 0) return false;
  const to: BoxState = lines.some((line) => line.box === 'none')
    ? 'unticked'
    : lines.some((line) => line.box === 'unticked')
      ? 'ticked'
      : 'none';
  // Each change from the last line up, so the positions of the lines before it hold; a run of
  // plain lines is made one checklist, and a run of checklist items made plain lines at once.
  type Step =
    | { readonly kind: 'edit'; readonly line: BoxLine }
    | { readonly kind: 'tick'; readonly item: number }
    | { readonly kind: 'list'; readonly from: number; to: number; tail: BoxLine };
  const steps: Step[] = [];
  const adjacent = (before: BoxLine, after: BoxLine): boolean => {
    if (before.form === 'plain') return before.pos + before.node.nodeSize === after.pos;
    const item = state.doc.nodeAt(before.item);
    return item !== null && before.item + item.nodeSize === after.item;
  };
  for (const line of lines) {
    const listed =
      (line.form === 'plain' && to === 'unticked') || (line.form === 'task' && to === 'none');
    if (listed) {
      const last = steps.at(-1);
      const end = line.pos + line.node.nodeSize - 1;
      if (last?.kind === 'list' && last.tail.form === line.form && adjacent(last.tail, line)) {
        last.to = end;
        last.tail = line;
      } else steps.push({ kind: 'list', from: line.pos + 1, to: end, tail: line });
      continue;
    }
    if (line.form === 'task') {
      if (to === 'ticked' && line.box === 'unticked') steps.push({ kind: 'tick', item: line.item });
      continue;
    }
    if (line.form === 'text' && (to !== 'unticked' || line.box === 'none'))
      steps.push({ kind: 'edit', line });
  }
  const { selection } = state;
  const chain = editor.chain();
  for (const step of steps.reverse()) {
    if (step.kind === 'list') {
      chain.setTextSelection({ from: step.from, to: step.to }).toggleTaskList();
    } else if (step.kind === 'tick') {
      chain.command(({ tr }) => {
        tr.setNodeAttribute(step.item, 'checked', true);
        return true;
      });
    } else {
      const { line } = step;
      chain.command(({ tr }) => {
        applyEdits(tr, line.pos + 1, checkboxEdits(line.run, symbols, index, to, line.text));
        return true;
      });
    }
  }
  return chain
    .command(({ tr }) => {
      tr.setSelection(selection.map(tr.doc, tr.mapping));
      return true;
    })
    .scrollIntoView()
    .run();
}

/**
 * A list item slot's toggle on the selection's lines (A1632). Bulleted and Numbered make them
 * that kind of item, or plain lines when they already are. Checkbox steps through ☐, ☑ and no
 * box, stacked with the lines' symbols (`toggleCheckbox`, A1678). False when no line may be one.
 */
function toggleListItem(editor: Editor, kind: SymbolKind): boolean {
  const { state } = editor;
  const lines = symbolLines(state);
  if (lines.length === 0) return false;
  if (kind === 'checkbox') return toggleCheckbox(editor);
  const chain = editor.chain();
  if (kind === 'bullet') return chain.toggleBulletList().run();
  if (kind === 'ordered') return chain.toggleOrderedList().run();
  return false;
}

/**
 * Whether a symbol can go on the selection's lines (it holds a paragraph, item or heading), and
 * there are symbols to put (none while Line Symbols is off, PEN-389).
 */
export const canHaveSymbols = (state: EditorState): boolean =>
  lineSymbolsOf(state).length > 0 && symbolLines(state).length > 0;

/**
 * Toggles the symbol in slot `index` (0-based) on every line in the selection (A740, A744):
 * added at its place by list order if any line lacks it, otherwise removed from each. Other
 * symbols are untouched. One transaction, so one undo step. False when the slot is empty or
 * the selection holds no line that may carry a symbol.
 */
function toggleLineSymbol(index: number) {
  return (state: EditorState, dispatch?: (tr: Transaction) => void): boolean => {
    const symbols = lineSymbolsOf(state);
    // A list item slot, and the Checkbox, need the editor's list commands: `toggleSymbolIn`
    // (A1632). Strikethrough is text in the run, as a glyph is (A1679).
    const kind = symbols[index]?.kind;
    if (!symbols[index] || (kind && kind !== 'strike')) return false;
    const lines = symbolLines(state);
    if (lines.length === 0) return false;
    const texts = lines.map(({ node }) => leadingText(node));
    const runs = texts.map((text) => symbolRun(text, symbols));
    const add = runs.some((run) => !run.tokens.some((token) => token.index === index));
    if (!dispatch) return true;
    const tr = state.tr;
    // Last line first, so earlier positions hold.
    for (let line = lines.length - 1; line >= 0; line--) {
      const edits = symbolEdits(runs[line]!, symbols, index, add, texts[line]);
      applyEdits(tr, lines[line]!.pos + 1, edits);
    }
    if (!tr.docChanged) return true;
    dispatch(tr.scrollIntoView());
    return true;
  };
}

/**
 * Runs a toggle on a view as its own undo step (A744), as moving a block is: typing just before
 * or after it is not undone with it.
 */
export function toggleSymbolIn(view: EditorView, index: number, fromKey = false): boolean {
  // A key's selection is the browser's (it may have just moved it); a menu's or the palette's
  // is the editor's, which a refocus must not replace with wherever the browser put the caret.
  if (fromKey && view.hasFocus()) readDOMSelection(view);
  const kind = lineSymbolsOf(view.state)[index]?.kind;
  if (kind && kind !== 'strike') {
    // A list item slot or the Checkbox (A1632, A1678) runs the editor's list commands, as its
    // own undo step too.
    const editor = (view.dom as HTMLElement & { editor?: Editor }).editor;
    return editor ? asOwnUndoStep(view, () => toggleListItem(editor, kind)) : false;
  }
  return toggleLineSymbol(index)(view.state, (tr) => dispatchMove(view, tr));
}

/** Ticks or unticks the box in the margin clicked at `widgetPos` (A1678), as its own undo step. */
export function tickMarginCheckbox(view: EditorView, widgetPos: number): void {
  const { state } = view;
  const symbols = lineSymbolsOf(state);
  const index = symbols.findIndex((symbol) => symbol.kind === 'checkbox');
  const $pos = state.doc.resolve(Math.min(widgetPos, state.doc.content.size));
  if (index < 0 || !$pos.parent.isTextblock) return;
  const text = leadingText($pos.parent);
  const run = symbolRun(text, symbols);
  const box = runBox(run, symbols);
  if (box === 'none') return;
  const tr = state.tr;
  const to = box === 'ticked' ? 'unticked' : 'ticked';
  applyEdits(tr, $pos.start(), checkboxEdits(run, symbols, index, to, text));
  if (tr.docChanged) dispatchMove(view, tr);
}
