/**
 * The caret at the edge of a line, beside a table or a list (A2022). ProseMirror selects the whole
 * block next door when it can't join a line to it: Backspace under a table, or Delete above one,
 * then any letter, replaced the table with that letter. A table's edge moves the caret into its
 * nearest cell instead, for the arrow keys too (a browser steps over the table); Delete above a
 * list joins its first line here, as Backspace joins a line to the one above. Enter over words from
 * one item into another makes an item.
 */
import { Extension, type Editor } from '@tiptap/core';
import { runsRightToLeft } from './text-direction';
import { Fragment, type Node as PMNode, type ResolvedPos } from '@tiptap/pm/model';
import {
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Command,
  type EditorState,
} from '@tiptap/pm/state';
import { liftTarget, findWrapping } from '@tiptap/pm/transform';
import { LIST_ITEM_TYPES, LIST_TYPES } from '@penmoss/core/doc-json';
import { isApplePlatform } from '../keys';

interface Neighbour {
  readonly pos: number;
  readonly node: PMNode;
}

/** The block after (`1`) or before (`-1`) the caret's own, out of a quote or an item if need be. */
function neighbour($at: ResolvedPos, dir: 1 | -1): Neighbour | null {
  if ($at.parent.type.spec.isolating) return null;
  for (let depth = $at.depth - 1; depth >= 0; depth -= 1) {
    const parent = $at.node(depth);
    const index = $at.index(depth) + dir;
    if (index >= 0 && index < parent.childCount) {
      const node = parent.child(index);
      const pos = dir === 1 ? $at.after(depth + 1) : $at.before(depth + 1) - node.nodeSize;
      return { pos, node };
    }
    if (parent.type.spec.isolating) return null;
  }
  return null;
}

/** The caret, when it is at the end (`1`) or the start (`-1`) of its line. */
function caretAtEdge(state: EditorState, dir: 1 | -1): ResolvedPos | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.$cursor) return null;
  const { $cursor } = selection;
  const edge = dir === 1 ? $cursor.parent.content.size : 0;
  return $cursor.parentOffset === edge ? $cursor : null;
}

/** Puts the caret in the table's first cell (`1`) or at the end of its last (`-1`). */
const intoTable =
  (dir: 1 | -1, erase: boolean): Command =>
  (state, dispatch) => {
    const $caret = caretAtEdge(state, dir);
    const next = $caret && neighbour($caret, dir);
    if (!next || next.node.type.name !== 'table') return false;
    if (!dispatch) return true;
    const tr = state.tr;
    const { pos, node } = next;
    // An empty line goes with the key that would have joined it, unless it is all its parent has.
    const line = $caret.parent;
    const holder = $caret.node(-1);
    if (erase && line.content.size === 0 && holder.childCount > 1)
      tr.delete($caret.before(), $caret.after());
    const inside = tr.mapping.map(dir === 1 ? pos + 1 : pos + node.nodeSize - 1, -dir);
    dispatch(tr.setSelection(Selection.near(tr.doc.resolve(inside), dir)).scrollIntoView());
    return true;
  };

/** Delete at the end of a line above a list: the first item's text comes up to it. */
const joinListBelow: Command = (state, dispatch) => {
  const $caret = caretAtEdge(state, 1);
  const next = $caret && neighbour($caret, 1);
  if (!next || !LIST_TYPES.has(next.node.type.name)) return false;
  const { pos, node: list } = next;
  const item = list.firstChild;
  const text = item?.firstChild;
  if (!item || !text?.isTextblock) return false;
  const tr = state.tr;
  if (!$caret.parent.type.validContent($caret.parent.content.append(text.content))) {
    // Code takes no links or bold: the caret goes to the list instead.
    dispatch?.(tr.setSelection(Selection.near(tr.doc.resolve(pos + 1), 1)).scrollIntoView());
    return true;
  }
  // What was under the first item takes its place, one list with the items after it.
  const left: PMNode[] = [];
  item.forEach((child, _offset, index) => {
    if (index > 0) left.push(child);
  });
  if (list.childCount > 1) {
    const others = list.content.cut(item.nodeSize);
    const last = left.at(-1);
    if (last?.type === list.type) left.splice(-1, 1, last.copy(last.content.append(others)));
    else left.push(list.copy(others));
  }
  const $list = state.doc.resolve(pos);
  const content = Fragment.from(left);
  if (!$list.parent.canReplace($list.index(), $list.index() + 1, content)) return false;
  if (!dispatch) return true;
  tr.replaceWith(pos, pos + list.nodeSize, content);
  tr.insert($caret.pos, text.content);
  dispatch(tr.setSelection(TextSelection.create(tr.doc, $caret.pos)).scrollIntoView());
  return true;
};

/**
 * Enter over a selection from one line into another, with a list at either end: the words go, and
 * what is left of the last line is an item of its own, as one Enter after a Backspace makes it.
 * TipTap splits only within one line, so it was a paragraph in the first item, or nothing at all.
 */
function enterOverItems(editor: Editor): boolean {
  const { selection } = editor.state;
  if (!(selection instanceof TextSelection) || selection.empty) return false;
  const { $from, $to } = selection;
  if ($from.sameParent($to) || $from.parent.type.spec.code || $to.parent.type.spec.code) {
    return false;
  }
  const inList = [$from, $to].some(($at) => LIST_ITEM_TYPES.has($at.node(-1).type.name));
  const inCell = [$from, $to].some(($at) => $at.parent.type.spec.isolating);
  if (!inList || inCell) return false;
  return editor
    .chain()
    .deleteSelection()
    .command(({ state, commands }) => {
      const { $from: $caret } = state.selection;
      const item = $caret.depth > 1 ? $caret.node(-1).type.name : '';
      return LIST_ITEM_TYPES.has(item)
        ? commands.splitListItem(item) || true
        : commands.splitBlock();
    })
    .scrollIntoView()
    .run();
}

/** A block in a list goes with its list: a quote can't start an item. */
const holdsLines = (node: PMNode) =>
  !LIST_TYPES.has(node.type.name) && !LIST_ITEM_TYPES.has(node.type.name);

/** Quotes the selected blocks, a list whole, or takes the quote around them away. */
export const toggleQuote: Command = (state, dispatch) => {
  const { $from, $to } = state.selection;
  const quote = state.schema.nodes['blockquote'];
  if (!quote) return false;
  const quoted = $from.blockRange($to, (node) => node.type === quote);
  if (quoted) {
    const target = liftTarget(quoted);
    if (target === null) return false;
    dispatch?.(state.tr.lift(quoted, target).scrollIntoView());
    return true;
  }
  const range = $from.blockRange($to, holdsLines);
  const wrapping = range && findWrapping(range, quote);
  if (!wrapping) return false;
  dispatch?.(state.tr.wrap(range, wrapping).scrollIntoView());
  return true;
};

const before = intoTable(-1, true);
const after = intoTable(1, true);
const left = intoTable(-1, false);
const right = intoTable(1, false);

function commandFor(event: KeyboardEvent): Command | null {
  const { key } = event;
  // The Mac's Ctrl+D and Ctrl+H are Delete and Backspace.
  const mac = isApplePlatform() && event.ctrlKey && !event.metaKey && !event.altKey;
  if (key === 'Backspace' || (mac && key === 'h')) return before;
  if (key === 'Delete' || (mac && key === 'd'))
    return (state, dispatch) => after(state, dispatch) || joinListBelow(state, dispatch);
  if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return null;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null;
  return (state, dispatch, view) => {
    // In a right-to-left line the left arrow goes on through the words.
    const back = view && runsRightToLeft(view.domAtPos(state.selection.from).node);
    return ((key === 'ArrowLeft') === !back ? left : right)(state, dispatch);
  };
}

export const BlockEdges = Extension.create({
  name: 'blockEdges',
  // Ahead of TipTap's own Backspace, Delete and quote keys.
  priority: 1000,

  addKeyboardShortcuts() {
    return {
      // Always taken: ProseMirror tries a key again without its Shift, and that one is Bold.
      'Mod-Shift-b': () => {
        toggleQuote(this.editor.state, this.editor.view.dispatch);
        return true;
      },
      Enter: () => enterOverItems(this.editor),
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('penmossBlockEdges'),
        props: {
          handleKeyDown: (view, event) =>
            commandFor(event)?.(view.state, view.dispatch, view) ?? false,
        },
      }),
    ];
  },
});
