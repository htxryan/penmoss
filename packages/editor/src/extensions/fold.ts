/**
 * Folding headings and list items (PEN-361). A heading directly in the note
 * folds its section: the blocks after it up to the next heading of the same or
 * a higher level. A list item with nested content folds everything after its
 * first line. Folds are per-device view state kept in the `FoldState` toggles
 * already use (callout.ts): never in the document, so folding writes nothing
 * to the note, git or other devices.
 *
 * The plugin holds the positions of the folded nodes, mapped through every
 * change; after each change it also takes the folds the device remembers for
 * the nodes now in the note, so a note that loads (or a fold another tab made)
 * shows folded. Hidden blocks get `display: none` through decorations, and a
 * selection that lands in hidden content (find, undo, a link to a heading)
 * opens the folds around it, as a toggle's body opens (hidden-content.ts).
 * Keys that would join into or step into hidden content stop at the fold's
 * visible line instead.
 */
import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  AllSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { memoryFoldState, type FoldState } from './callout';
import { LIST_ITEM_TYPES, LIST_TYPES } from '@penmoss/core/doc-json';

/** A heading or list item that can fold: it has something to hide. */
export interface Foldable {
  readonly kind: 'heading' | 'item';
  /** The node's start. */
  readonly pos: number;
  readonly node: PMNode;
  /** Where its device fold state lives (`FoldState`), e.g. `#h|2|Plans|0`. */
  readonly key: string;
  /** What it hides: from the end of its first line to the end of its section or item. */
  readonly from: number;
  readonly to: number;
  /** A heading, or a list item in a list directly in the note: its chevron sits in the gutter. */
  readonly gutter: boolean;
  /** An item's list: where its marker is, which its chevron sits beside. */
  readonly list?: 'bulletList' | 'orderedList' | 'taskList' | undefined;
}

export interface FoldPluginState {
  /** Starts of the folded headings and items, ascending. */
  readonly folded: readonly number[];
  /** Hidden ranges, `[from, to)`, ascending; nested ones included. */
  readonly hidden: readonly (readonly [number, number])[];
  readonly decorations: DecorationSet;
}

type FoldMeta =
  | { readonly fold: readonly number[] }
  | { readonly unfold: readonly number[] }
  | { readonly all: boolean };

export const foldKey = new PluginKey<FoldPluginState>('penmossFold');

/** Keys longer than this are cut (Android's app keeps keys up to 2,000 characters). */
const MAX_KEY_TEXT = 120;

const LISTS = LIST_TYPES;
const ITEMS = LIST_ITEM_TYPES;
/** Blocks that can hold lists (whose items fold); everything else is a leaf here. */
const CONTAINERS = new Set(['blockquote', 'callout', ...LISTS, ...ITEMS]);

const keyText = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, MAX_KEY_TEXT);

/**
 * Every heading and list item in `doc` that can fold, in document order. Their keys follow
 * toggles' (callout.ts): the text and how many alike come before, so they survive reloads
 * without block IDs (D2).
 */
export function foldables(doc: PMNode): Foldable[] {
  const out: Foldable[] = [];
  const seen = new Map<string, number>();
  const keyOf = (base: string) => {
    const index = seen.get(base) ?? 0;
    seen.set(base, index + 1);
    return `${base}|${index}`;
  };
  doc.forEach((node, pos, index) => {
    if (node.type.name === 'heading') {
      const level = node.attrs['level'] as number;
      // The section: up to the next heading of the same or a higher level.
      let to = doc.content.size;
      let at = pos + node.nodeSize;
      for (let next = index + 1; next < doc.childCount; next += 1) {
        const child = doc.child(next);
        if (child.type.name === 'heading' && (child.attrs['level'] as number) <= level) {
          to = at;
          break;
        }
        at += child.nodeSize;
      }
      const from = pos + node.nodeSize;
      const key = keyOf(`#h|${level}|${keyText(node.textContent)}`);
      if (to > from) out.push({ kind: 'heading', pos, node, key, from, to, gutter: true });
      return;
    }
    if (!CONTAINERS.has(node.type.name)) return;
    const topList = LISTS.has(node.type.name);
    node.descendants((child, offset, parent) => {
      if (!CONTAINERS.has(child.type.name)) return false;
      if (ITEMS.has(child.type.name)) {
        const childPos = pos + 1 + offset;
        const first = child.firstChild;
        const key = keyOf(`#li|${keyText(first?.textContent ?? '')}`);
        if (first && child.childCount > 1) {
          out.push({
            kind: 'item',
            pos: childPos,
            node: child,
            key,
            from: childPos + 1 + first.nodeSize,
            to: childPos + child.nodeSize - 1,
            gutter: topList && parent === node,
            list: parent?.type.name as Foldable['list'],
          });
        }
      }
      return true;
    });
  });
  return out;
}

/** The innermost foldable whose line or hidden part holds `pos`. */
function foldableAt(list: readonly Foldable[], pos: number): Foldable | null {
  let found: Foldable | null = null;
  for (const each of list) {
    if (each.pos > pos) break;
    if (pos < each.to && (!found || each.pos >= found.pos)) found = each;
  }
  return found;
}

function hiddenRanges(list: readonly Foldable[], folded: ReadonlySet<number>) {
  return list.filter((each) => folded.has(each.pos)).map((each) => [each.from, each.to] as const);
}

/** Whether `pos` is inside hidden content (a position at a hidden range's very start is not). */
function isHidden(hidden: FoldPluginState['hidden'], pos: number): boolean {
  return hidden.some(([from, to]) => pos > from && pos < to);
}

function chevron(each: Foldable, folded: boolean) {
  const { kind, gutter, list } = each;
  return (view: EditorView, getPos: () => number | undefined) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pm-fold-toggle';
    button.contentEditable = 'false';
    button.tabIndex = -1;
    if (gutter) button.dataset['gutter'] = 'true';
    if (list) button.dataset['list'] = list;
    button.dataset['event'] = 'editor.fold.toggle';
    const noun = kind === 'heading' ? 'Heading' : 'Item';
    const label = folded ? `Unfold ${noun}` : `Fold ${noun}`;
    button.setAttribute('aria-label', label);
    button.dataset['tip'] = label;
    button.setAttribute('aria-expanded', String(!folded));
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      event.preventDefault();
      const at = getPos();
      if (at === undefined) return;
      // The widget sits at the start of the first line: inside the heading, or the item's paragraph.
      setFolded(view, [kind === 'heading' ? at - 1 : at - 2], !folded);
    });
    return button;
  };
}

function ellipsis(kind: Foldable['kind']) {
  return (view: EditorView, getPos: () => number | undefined) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pm-fold-ellipsis';
    button.contentEditable = 'false';
    button.tabIndex = -1;
    button.textContent = '…';
    button.dataset['event'] = 'editor.fold.ellipsis';
    const label = kind === 'heading' ? 'Unfold Heading' : 'Unfold Item';
    button.setAttribute('aria-label', label);
    button.dataset['tip'] = label;
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      event.preventDefault();
      const at = getPos();
      if (at === undefined) return;
      const target = foldableAt(foldables(view.state.doc), at);
      if (target) setFolded(view, [target.pos], false);
    });
    return button;
  };
}

function decorate(doc: PMNode, list: readonly Foldable[], folded: ReadonlySet<number>) {
  const decorations: Decoration[] = [];
  for (const each of list) {
    const closed = folded.has(each.pos);
    // The first line: the heading itself, or the item's first block.
    const lineStart = each.kind === 'heading' ? each.pos + 1 : each.pos + 2;
    const lineEnd = each.from - 1;
    const first = each.kind === 'heading' ? each.node : each.node.firstChild;
    if (!first?.isTextblock) continue;
    decorations.push(
      Decoration.widget(lineStart, chevron(each, closed), {
        side: -2,
        key: `fold-${each.kind}-${closed}-${each.gutter}-${each.list ?? ''}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    );
    if (!closed) continue;
    decorations.push(
      Decoration.node(each.pos, each.pos + each.node.nodeSize, { class: 'pm-fold-closed' }),
      Decoration.widget(lineEnd, ellipsis(each.kind), {
        side: 2,
        key: `fold-ellipsis-${each.kind}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    );
    if (each.kind === 'heading') {
      doc.nodesBetween(each.from, each.to, (node, pos) => {
        if (pos >= each.from) {
          decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'pm-fold-hidden' }));
        }
        return false;
      });
    }
  }
  return DecorationSet.create(doc, decorations);
}

function build(doc: PMNode, folded: ReadonlySet<number>, list = foldables(doc)): FoldPluginState {
  const kept = new Set(list.filter((each) => folded.has(each.pos)).map((each) => each.pos));
  return {
    folded: [...kept].sort((a, b) => a - b),
    hidden: hiddenRanges(list, kept),
    decorations: decorate(doc, list, kept),
  };
}

/** The folds of a fresh document: those this device remembers. */
function remembered(list: readonly Foldable[], folds: FoldState): Set<number> {
  return new Set(list.filter((each) => folds.isOpen(each.key) === false).map((each) => each.pos));
}

function applyFold(
  tr: Transaction,
  previous: FoldPluginState,
  state: EditorState,
  folds: FoldState,
): FoldPluginState {
  const meta = tr.getMeta(foldKey) as FoldMeta | undefined;
  if (!meta && !tr.docChanged) return previous;
  const list = foldables(state.doc);
  const byPos = new Map(list.map((each) => [each.pos, each]));
  // Folds made before this change, where their nodes are now.
  const folded = new Set<number>();
  for (const pos of previous.folded) {
    const mapped = tr.mapping.mapResult(pos, 1);
    if (!mapped.deleted && byPos.has(mapped.pos)) folded.add(mapped.pos);
  }
  if (tr.docChanged) {
    for (const each of list) {
      const open = folds.isOpen(each.key);
      if (open === false) folded.add(each.pos);
      // A folded heading or item whose text changed keeps its fold, under its new key.
      else if (folded.has(each.pos)) folds.setOpen(each.key, false);
    }
  }
  if (meta) {
    const changes: Array<[Foldable, boolean]> = [];
    if ('all' in meta) for (const each of list) changes.push([each, meta.all]);
    else {
      const wanted = 'fold' in meta;
      for (const pos of 'fold' in meta ? meta.fold : meta.unfold) {
        const each = byPos.get(pos);
        if (each) changes.push([each, wanted]);
      }
    }
    for (const [each, fold] of changes) {
      if (fold === folded.has(each.pos) && folds.isOpen(each.key) === !fold) continue;
      if (fold) folded.add(each.pos);
      else folded.delete(each.pos);
      folds.setOpen(each.key, !fold);
    }
  }
  return build(state.doc, folded, list);
}

/** Folds (or unfolds) the headings and items starting at `positions`, in one transaction. */
export function setFolded(view: EditorView, positions: readonly number[], fold: boolean): boolean {
  const state = foldKey.getState(view.state);
  if (!state) return false;
  const tr = view.state.tr.setMeta(foldKey, fold ? { fold: positions } : { unfold: positions });
  if (fold) keepSelectionVisible(view.state, tr, positions);
  view.dispatch(tr);
  return true;
}

/**
 * A caret that a fold would hide goes to the end of the fold's visible line, so folding never
 * leaves it in hidden text (which would open the fold again).
 */
function keepSelectionVisible(state: EditorState, tr: Transaction, positions: readonly number[]) {
  const list = foldables(state.doc).filter((each) => positions.includes(each.pos));
  const { from, to } = state.selection;
  for (const each of list) {
    if (to > each.from && from < each.to) {
      // The end of its first line: the heading's text, or the item's first block.
      tr.setSelection(TextSelection.create(tr.doc, each.from - 1));
      return;
    }
  }
}

/** The heading or item to fold or unfold for the selection: the innermost around it. */
function targetAt(state: EditorState, wantFolded: boolean): Foldable | null {
  const plugin = foldKey.getState(state);
  if (!plugin) return null;
  const folded = new Set(plugin.folded);
  const list = foldables(state.doc);
  const pos = state.selection.from;
  const around = list
    .filter((each) => each.pos <= pos && pos < each.to)
    .sort((a, b) => b.pos - a.pos);
  return around.find((each) => folded.has(each.pos) === wantFolded) ?? null;
}

/** Fold: the innermost unfolded heading or item around the caret. False when there is none. */
export function foldAtSelection(editor: Editor): boolean {
  const target = targetAt(editor.state, false);
  return target ? setFolded(editor.view, [target.pos], true) : false;
}

/** Unfold: the innermost folded heading or item around the caret. False when there is none. */
export function unfoldAtSelection(editor: Editor): boolean {
  const target = targetAt(editor.state, true);
  return target ? setFolded(editor.view, [target.pos], false) : false;
}

/** Fold All or Unfold All: every heading and item in the note. False when nothing can fold. */
export function setAllFolded(editor: Editor, fold: boolean): boolean {
  const plugin = foldKey.getState(editor.state);
  if (!plugin) return false;
  const list = foldables(editor.state.doc);
  if (list.length === 0) return false;
  const tr = editor.state.tr.setMeta(foldKey, { all: fold });
  if (fold) {
    // The caret goes to the first visible line above it.
    const { from } = editor.state.selection;
    const top = list
      .filter((each) => each.pos <= from && from < each.to)
      .sort((a, b) => a.pos - b.pos)[0];
    if (top && from > top.from - 1) {
      tr.setSelection(TextSelection.create(tr.doc, top.from - 1));
    }
  }
  editor.view.dispatch(tr);
  return true;
}

/**
 * Opens every fold hiding `pos` (a link to a heading, a find match), so it shows. True when
 * something opened.
 */
export function revealPosition(view: EditorView, pos: number): boolean {
  const plugin = foldKey.getState(view.state);
  if (!plugin || !isHidden(plugin.hidden, pos)) return false;
  const list = foldables(view.state.doc);
  const folded = new Set(plugin.folded);
  const opening = list.filter((each) => folded.has(each.pos) && pos > each.from && pos < each.to);
  if (opening.length === 0) return false;
  view.dispatch(view.state.tr.setMeta(foldKey, { unfold: opening.map((each) => each.pos) }));
  return true;
}

/** The end of the hidden section a folded heading at `pos` carries along when moved, or null. */
export function foldedSectionEnd(state: EditorState, pos: number): number | null {
  const plugin = foldKey.getState(state);
  if (!plugin?.folded.includes(pos)) return null;
  const node = state.doc.nodeAt(pos);
  if (node?.type.name !== 'heading' || state.doc.resolve(pos).depth !== 0) return null;
  const found = foldables(state.doc).find((each) => each.pos === pos);
  return found ? found.to : null;
}

/** Whether `pos` is in content a fold hides. */
export function isFoldHidden(state: EditorState, pos: number): boolean {
  const plugin = foldKey.getState(state);
  return plugin ? isHidden(plugin.hidden, pos) : false;
}

/** The selection's folds to open: any hidden range its ends are in. */
function revealFor(state: EditorState): number[] {
  const plugin = foldKey.getState(state);
  if (!plugin || plugin.hidden.length === 0) return [];
  const { selection } = state;
  if (selection instanceof AllSelection) return [];
  const ends = [selection.from, selection.to];
  if (!ends.some((pos) => isHidden(plugin.hidden, pos))) return [];
  const folded = new Set(plugin.folded);
  return foldables(state.doc)
    .filter((each) => folded.has(each.pos))
    .filter((each) => ends.some((pos) => pos > each.from && pos < each.to))
    .map((each) => each.pos);
}

const BACK = new Set(['Backspace', 'ArrowLeft', 'ArrowUp']);
const FORWARD = new Set(['Delete', 'ArrowRight', 'ArrowDown']);

/**
 * Backspace, Delete and the arrows at the edge of a line next to hidden content: the caret
 * stops on the fold's visible line, or steps over the hidden content, rather than joining
 * into it or moving into it out of sight.
 */
function handleKeyDown(view: EditorView, event: KeyboardEvent): boolean {
  const back = BACK.has(event.key);
  if (!back && !FORWARD.has(event.key)) return false;
  if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
  const plugin = foldKey.getState(view.state);
  if (!plugin || plugin.hidden.length === 0) return false;
  const { selection } = view.state;
  if (!selection.empty || !(selection instanceof TextSelection)) return false;
  const { $head } = selection;
  if (!$head.parent.isTextblock) return false;
  const atStart = $head.parentOffset === 0;
  const atEnd = $head.parentOffset === $head.parent.content.size;
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    let edge: boolean;
    try {
      edge = view.endOfTextblock(back ? 'up' : 'down');
    } catch {
      edge = back ? atStart : atEnd;
    }
    if (!edge) return false;
  } else if (back ? !atStart : !atEnd) return false;
  const outside = back ? $head.before() : $head.after();
  const next = Selection.findFrom(view.state.doc.resolve(outside), back ? -1 : 1, true);
  if (!next || !isHidden(plugin.hidden, next.from)) return false;
  // Before the hidden content: back to the fold's line. After: on to the next visible line.
  const range = plugin.hidden.find(([from, to]) => next.from > from && next.from < to)!;
  if (back) {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, range[0] - 1)));
    return true;
  }
  if (event.key === 'Delete') return true;
  const after = Selection.findFrom(view.state.doc.resolve(range[1]), 1, true);
  if (after) view.dispatch(view.state.tr.setSelection(after).scrollIntoView());
  return true;
}

export interface FoldingOptions {
  foldState: FoldState;
}

/** Heading and list folding (PEN-361): chevrons, hidden sections and device fold state. */
export const Folding = Extension.create<FoldingOptions>({
  name: 'folding',
  // Ahead of the list and join keymaps that would reach into hidden content.
  priority: 1001,

  addOptions() {
    return { foldState: memoryFoldState() };
  },

  addProseMirrorPlugins() {
    const folds = this.options.foldState;
    return [
      new Plugin<FoldPluginState>({
        key: foldKey,
        state: {
          init: (_config, state) => build(state.doc, remembered(foldables(state.doc), folds)),
          apply: (tr, previous, _old, state) => applyFold(tr, previous, state, folds),
        },
        props: {
          decorations: (state) => foldKey.getState(state)?.decorations ?? DecorationSet.empty,
          handleKeyDown,
        },
        // A selection that lands in hidden content (find, undo, a link) opens its folds. After the
        // view updates, as hidden-content.ts does: the editor's guard runs appendTransaction for
        // local document changes only, and a selection alone must open folds too.
        view: () => ({
          update(view, previous) {
            const { state } = view;
            if (state.selection.eq(previous.selection) && state.doc.eq(previous.doc)) return;
            const opening = revealFor(state);
            if (opening.length > 0) view.dispatch(state.tr.setMeta(foldKey, { unfold: opening }));
          },
        }),
      }),
    ];
  },
});
