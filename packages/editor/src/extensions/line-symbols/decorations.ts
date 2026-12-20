/**
 * Line symbols decorations and navigation guards (T44, D36, A741, A745, A1678–A1680):
 * builds inline hide/strike decorations, margin widgets, gutter slot counts, incremental
 * changed-line scanning, and caret-outside-run / Backspace / Arrow / Enter helpers.
 */
import {
  DEFAULT_SYMBOLS,
  GUTTER_SLOTS,
  gutterSlots,
  runIsStruck,
  symbolInk,
  symbolRun,
  tokenGlyph,
  tokenSpokenName,
  type LineSymbol,
  type SymbolRun,
} from '@penmoss/core/line-symbols';
import type { Node as PMNode, ResolvedPos } from '@tiptap/pm/model';
import {
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { AttrStep, ReplaceAroundStep } from '@tiptap/pm/transform';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { fitSymbols, toggleSymbolPopover } from '../symbol-overflow';

export interface PluginState {
  readonly symbols: readonly LineSymbol[];
  /** Where the caret's line starts (-1: none); its bare last glyph is not drawn (A741). */
  readonly caretLine: number;
  readonly decorations: DecorationSet;
  /**
   * How many drawn margins take one, two and three or more of the gutter's slots (A1680), at
   * 1, 2 and 3; kept up to date as lines are drawn and removed, so no keystroke counts them all.
   */
  readonly counts: readonly number[];
}

/** No margins drawn yet. */
const NO_COUNTS: readonly number[] = [0, 0, 0, 0];

/** The slots a margin's widget takes in the gutter: none in a cell, which draws before its text. */
export const gutterOf = (spec: unknown): number => {
  const slots = (spec as { gutter?: unknown } | null)?.gutter;
  return typeof slots === 'number' ? slots : 0;
};

export type Meta = { readonly symbols: readonly LineSymbol[] } | { readonly raw: true };

export const lineSymbolsKey = new PluginKey<PluginState>('penmossLineSymbols');

/**
 * Reads where the browser has the caret now, if ProseMirror has not yet (A745). The browser
 * reports a caret moved by a key (an arrow, Home) a moment later, in `selectionchange`; a key
 * pressed meanwhile would act on the old selection, and a Backspace left to the browser would
 * delete the margin's widget with the symbols. ProseMirror's own observer reads it, as it does
 * before handling a key of its own.
 */
export function readDOMSelection(view: EditorView, event?: KeyboardEvent): void {
  // Never for a key ProseMirror made up itself (T44 review B1): Chrome on Android and Safari on
  // iOS let the browser split a line on Enter, and ProseMirror's observer, while it reads that
  // change, sends an Enter of its own; reading the DOM again inside that read would take the
  // half-split selection. Nor while composing or for a soft keyboard's key (keyCode 229), when
  // ProseMirror leaves the DOM to the input method.
  if (event && (!event.isTrusted || event.keyCode === 229)) return;
  if (view.composing) return;
  const observer = (view as unknown as { domObserver?: { forceFlush?(): void; flush?(): void } })
    .domObserver;
  observer?.forceFlush?.();
  observer?.flush?.();
}

/** A selection put inside a run on purpose (Enter splitting the line at its start). */
export const isRaw = (tr: Transaction) => {
  const meta = tr.getMeta(lineSymbolsKey) as Meta | undefined;
  return meta !== undefined && 'raw' in meta;
};

/** Blocks whose lines never carry symbols (D36: not code or callouts). */
export const NO_SYMBOLS = new Set(['codeBlock', 'callout', 'blockMath', 'rawMarkdown']);
/**
 * Textblocks that may (a list or checklist item's line is its paragraph). A table cell is a
 * textblock of its own, inline only as GFM's are (A9), so its symbols are its text's leading
 * glyphs, `| ★ Ship it |` (T52 item 2).
 */
const SYMBOL_BLOCKS = new Set(['paragraph', 'heading', 'tableCell', 'tableHeader']);

/** Whether a textblock is a table cell, where symbols sit before the text (T52 item 2). */
export const isCell = (block: PMNode) => block.type.spec.tableRole !== undefined;

/** What a margin does when clicked: opens the picker, or ticks the line's Checkbox (A1678). */
export interface Drawing {
  readonly open: (view: EditorView, pos: number) => void;
  readonly tick: (view: EditorView, pos: number) => void;
}

/** Longest leading text a run is read from: nine symbols of the longest glyph, and more. */
const LEADING_TEXT_CHARS = 400;

/** The text at the start of a textblock, up to its first inline node that is not text. */
export function leadingText(block: PMNode): string {
  let text = '';
  for (let index = 0; index < block.childCount; index++) {
    const child = block.child(index);
    // Something follows that is not text (a picture, a break), or more text: the line does not
    // end here, so a last glyph without its space is not a symbol (T44 review).
    if (!child.isText || text.length >= LEADING_TEXT_CHARS) return `${text}\ufffc`;
    text += child.text ?? '';
  }
  return text;
}

/** Whether the textblock at `$pos`'s parent may carry symbols. */
export function symbolLine($pos: ResolvedPos): boolean {
  if (!SYMBOL_BLOCKS.has($pos.parent.type.name)) return false;
  for (let depth = $pos.depth - 1; depth > 0; depth--) {
    if (NO_SYMBOLS.has($pos.node(depth).type.name)) return false;
  }
  return true;
}

/** Where the textblock holding the selection's head starts, or -1. */
export function caretLineOf(state: EditorState): number {
  const { $head } = state.selection;
  return $head.parent.isTextblock && $head.depth > 0 ? $head.before() : -1;
}

/**
 * The symbol run of the textblock around `$pos`, or null when it has none or may not. `$pos`
 * is a selection end, so a last glyph with no space after it is text here, as it is drawn on
 * the caret's line (A741).
 */
export function runAt($pos: ResolvedPos, symbols: readonly LineSymbol[]): SymbolRun | null {
  if (!$pos.parent.isTextblock || !symbolLine($pos)) return null;
  const run = symbolRun(leadingText($pos.parent), symbols, false);
  return run.end > 0 ? run : null;
}

/** The person's symbols in an editor's state. */
export function lineSymbolsOf(state: EditorState): readonly LineSymbol[] {
  return lineSymbolsKey.getState(state)?.symbols ?? DEFAULT_SYMBOLS;
}

/** A run's symbols as they are named (T51 item 12, A940): by their glyphs, a box as ☐ or ☑. */
const glyphs = (run: SymbolRun, symbols: readonly LineSymbol[]) =>
  run.tokens.map((token) => tokenGlyph(token, symbols));

/** The margin's DOM for a run: the glyphs, coloured, and read once for screen readers. */
function gutter(
  run: SymbolRun,
  symbols: readonly LineSymbol[],
  view: EditorView,
  getPos: () => number | undefined,
  draw: Drawing,
  cell: boolean,
): HTMLElement {
  const doc = view.dom.ownerDocument;
  const element = doc.createElement('span');
  element.className = cell ? 'pm-symbols pm-symbols-cell' : 'pm-symbols';
  element.contentEditable = 'false';
  element.dataset['testid'] = 'line-symbols';
  const labels = glyphs(run, symbols);
  element.title = `${labels.join(' ')}: Click to Change`;
  for (const token of run.tokens) {
    const symbol = symbols[token.index]!;
    const glyph = doc.createElement('span');
    glyph.className = 'pm-symbol';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.dataset['symbol'] = String(token.index + 1);
    // A box ticks with a click, as a checklist item's does (A1678).
    if (symbol.kind === 'checkbox') {
      glyph.dataset['box'] = token.checked ? 'ticked' : 'unticked';
      glyph.dataset['event'] = 'editor.symbol.tick';
      glyph.title = token.checked ? 'Click to Untick' : 'Click to Tick';
    }
    // An emoji keeps its own colours (A1588); Checkbox is drawn by CSS to match taskList.
    const ink = symbol.kind === 'checkbox' ? null : symbolInk(symbol);
    if (ink) glyph.style.color = ink;
    glyph.textContent = tokenGlyph(token, symbols);
    element.append(glyph);
  }
  // Read before the line (A745, A940): "★ !: Send the form", with an older symbol's name too
  // ("★ Important ! Follow-up: …"), as punctuation alone may be read as nothing (T51 review).
  const spoken = doc.createElement('span');
  spoken.className = 'pm-symbols-label';
  spoken.textContent = `${run.tokens.map((token) => tokenSpokenName(token, symbols)).join(' ')}: `;
  element.append(spoken);
  // The gutter holds three slots at most (A1680): past that the first two and a "+N" chip.
  fitSymbols(element, GUTTER_SLOTS);
  // A tap on the "+N" chip shows every symbol (T52 item 3): touch has no hover. Cancelling the
  // press keeps the browser from sending the mouse events that open the picker.
  element.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' || !(event.target instanceof Element)) return;
    if (!event.target.closest('.pm-symbols-more')) return;
    event.preventDefault();
    toggleSymbolPopover(element);
  });
  // A click opens the picker for this line; the editor keeps its focus until then. A click on a
  // box ticks or unticks it instead (A1678).
  element.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    toggleSymbolPopover(element, false);
    const pos = getPos();
    if (pos === undefined) return;
    const box = event.target instanceof Element && event.target.closest('.pm-symbol[data-box]');
    if (box) draw.tick(view, pos);
    else draw.open(view, pos);
  });
  return element;
}

/**
 * The decorations of one line (a paragraph or heading where symbols may go): its run hidden
 * and the margin's widget after it. Nothing on the block itself, so mapping the set through a
 * keystroke never touches every symbol line (T44 review: a node decoration per line lives in
 * its parent's set and is mapped on every change there).
 */
export function decorateLine(
  doc: PMNode,
  block: PMNode,
  pos: number,
  symbols: readonly LineSymbol[],
  draw: Drawing,
  out: Decoration[],
  caretLine: number,
): void {
  if (!SYMBOL_BLOCKS.has(block.type.name) || !symbolLine(doc.resolve(pos + 1))) return;
  // A glyph with no space after it, ending the line, is drawn only once the caret has left the
  // line: typing `!` then a word, or `![[`, never hides the `!` (A741, A742).
  const run = symbolRun(leadingText(block), symbols, pos !== caretLine);
  if (run.end === 0) return;
  const start = pos + 1;
  const end = start + run.end;
  const cell = isCell(block);
  out.push(
    Decoration.inline(start, end, { class: 'pm-symbol-run' }),
    Decoration.widget(end, (view, getPos) => gutter(run, symbols, view, getPos, draw, cell), {
      side: -1,
      marks: [],
      ignoreSelection: true,
      stopEvent: () => true,
      // The gutter's slots it takes (A1680): a cell's symbols sit before its text instead.
      gutter: cell ? 0 : Math.min(GUTTER_SLOTS, run.tokens.length),
      key: `symbols:${cell ? 'cell:' : ''}${run.tokens
        .map((token) => {
          const symbol = symbols[token.index]!;
          return `${tokenGlyph(token, symbols)}|${symbol.name}|${symbol.colour}`;
        })
        .join('/')}`,
    }),
  );
  // Strikethrough strikes the line's text through, not its symbols (A1679).
  const textEnd = pos + block.nodeSize - 1;
  if (runIsStruck(run, symbols) && end < textEnd)
    out.push(Decoration.inline(end, textEnd, { class: 'pm-symbol-struck' }));
}

/** How many of `decorations`' margins take one, two and three slots (at 1, 2 and 3). */
export function countGutters(decorations: readonly Decoration[], into = [...NO_COUNTS], sign = 1) {
  for (const decoration of decorations) {
    const slots = gutterOf(decoration.spec);
    if (slots > 0) into[slots]! += sign;
  }
  return into;
}

export function decorateAll(
  doc: PMNode,
  symbols: readonly LineSymbol[],
  draw: Drawing,
  caretLine: number,
): { decorations: DecorationSet; counts: readonly number[] } {
  const out: Decoration[] = [];
  if (symbols.length > 0) {
    doc.descendants((node, pos) => {
      if (NO_SYMBOLS.has(node.type.name)) return false;
      if (!node.isTextblock) return true;
      decorateLine(doc, node, pos, symbols, draw, out, caretLine);
      return false;
    });
  }
  // Counted first: building the set empties the array.
  const counts = countGutters(out);
  return { decorations: DecorationSet.create(doc, out), counts };
}

/**
 * How many slots the note's symbol gutter has (A1680): the widest stack drawn in its margin,
 * up to three; none without symbols. Cells, which draw theirs before the text, take none.
 */
export function symbolGutterSlots(state: EditorState): number {
  const counts = lineSymbolsKey.getState(state)?.counts ?? NO_COUNTS;
  const widest = [3, 2, 1].find((slots) => (counts[slots] ?? 0) > 0) ?? 0;
  return gutterSlots(widest);
}

/**
 * The textblocks a transaction may have changed the run of: those its steps touched, the
 * ones just beside each change (a split or join), and, for a step that wraps or lifts content
 * (into or out of a callout), every line it moved. Typing in one item of a long list finds
 * that item only.
 */
export function changedLines(doc: PMNode, tr: Transaction): Map<number, PMNode> {
  let ranges: Array<[number, number]> = [];
  tr.steps.forEach((step, index) => {
    const map = tr.mapping.maps[index] ?? step.getMap();
    ranges = ranges.map(([from, to]) => [map.map(from, -1), map.map(to, 1)]);
    if (step instanceof ReplaceAroundStep) {
      ranges.push([map.map(step.from, -1), map.map(step.to, 1)]);
    } else if (step instanceof AttrStep) ranges.push([step.pos, step.pos + 1]);
    else map.forEach((_oldStart, _oldEnd, from, to) => ranges.push([from, to]));
  });
  const found = new Map<number, PMNode>();
  const size = doc.content.size;
  for (const [from, to] of ranges) {
    const a = Math.max(0, Math.min(from - 1, size));
    const b = Math.min(size, Math.max(to + 1, a + 1));
    if (a >= b) continue;
    doc.nodesBetween(a, b, (node, pos) => {
      if (!node.isTextblock) return true;
      found.set(pos, node);
      return false;
    });
  }
  return found;
}

/**
 * A selection end inside a run, moved to the line's text (A745). The very start of the line
 * stays for a range (a whole line selected, symbols and all); a caret always goes to the text.
 */
export function outsideRun(
  doc: PMNode,
  pos: number,
  symbols: readonly LineSymbol[],
  caret: boolean,
): number {
  const $pos = doc.resolve(pos);
  const run = runAt($pos, symbols);
  if (!run) return pos;
  const offset = $pos.parentOffset;
  if (offset >= run.end || (!caret && offset === 0)) return pos;
  return $pos.start() + run.end;
}

/** Where ← from the start of a line's text goes: the end of the line before (null: none). */
export function lineBefore(state: EditorState, $head: ResolvedPos): number | null {
  const before = Selection.findFrom(state.doc.resolve($head.before()), -1, true);
  return before ? before.head : null;
}

/** Backspace at the start of a symbol line's text: the last symbol goes, glyph and space (A745). */
export function removeLastSymbol(view: EditorView, start: number, run: SymbolRun): void {
  const last = run.tokens[run.tokens.length - 1]!;
  view.dispatch(view.state.tr.delete(start + last.from, start + last.to).scrollIntoView());
}

/** The arrow key that moves back through the line's text: ← in left-to-right text, → in RTL. */
export function backwardKey(view: EditorView, $head: ResolvedPos): string {
  const line = $head.depth > 0 ? view.nodeDOM($head.before()) : null;
  const element = line instanceof HTMLElement ? line : view.dom;
  const rtl = element.ownerDocument.defaultView?.getComputedStyle(element).direction === 'rtl';
  return rtl ? 'ArrowRight' : 'ArrowLeft';
}

/** The caret at the start of a symbol line's text, with that line's run; else null. */
export function atTextStart(state: EditorState): { $head: ResolvedPos; run: SymbolRun } | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return null;
  const { $head } = selection;
  const run = runAt($head, lineSymbolsOf(state));
  if (!run || $head.parentOffset !== run.end) return null;
  return { $head, run };
}
