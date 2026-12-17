/**
 * Zoom into a list item (PEN-361, the Outliner plugin's Zoom In): the note shows only that item
 * and the items under it, with a crumb above them back to the whole note. Nothing is written:
 * the rest is hidden by decorations, and edits still go to the note. Zoom Out, the crumb, or the
 * item going away shows everything again. Per editor, never saved.
 */
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

const ITEM_TYPES = new Set(['listItem', 'taskItem']);
const LIST_TYPES = new Set(['bulletList', 'orderedList', 'taskList']);

interface ZoomState {
  /** The zoomed item's position, mapped through every change; null when not zoomed. */
  readonly pos: number | null;
}

export const listZoomKey = new PluginKey<ZoomState>('penmossListZoom');

/** Whether the editor is zoomed into an item. */
export function zoomedItem(state: EditorState): number | null {
  return listZoomKey.getState(state)?.pos ?? null;
}

/** The list item at `pos`, or null. */
function itemAt(doc: PMNode, pos: number): PMNode | null {
  const node = pos >= 0 && pos < doc.content.size ? doc.nodeAt(pos) : null;
  return node && ITEM_TYPES.has(node.type.name) ? node : null;
}

/** The innermost list item around the caret: its position, or null. */
export function caretItem(state: EditorState): number | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--)
    if (ITEM_TYPES.has($from.node(d).type.name)) return $from.before(d);
  return null;
}

/** A first line's words for the crumb. */
const lineOf = (item: PMNode) => {
  const first = item.firstChild;
  const text = first?.isTextblock ? first.textContent.trim() : '';
  return text.length > 40 ? `${text.slice(0, 39)}…` : text || 'Item';
};

function decorations(state: EditorState, pos: number, zoomOut: () => void): DecorationSet {
  const { doc } = state;
  const target = itemAt(doc, pos);
  if (!target) return DecorationSet.empty;
  const $pos = doc.resolve(pos);
  const out: Decoration[] = [];
  const crumbs: string[] = [];
  // Every block beside the path down to the item is hidden; so is each ancestor item's own text.
  for (let d = 0; d <= $pos.depth; d++) {
    const parent = $pos.node(d);
    const keep = d < $pos.depth ? $pos.before(d + 1) : pos;
    const start = d === 0 ? 0 : $pos.start(d);
    parent.forEach((child, offset) => {
      const at = start + offset;
      if (at === keep) return;
      if (d > 0 && ITEM_TYPES.has(parent.type.name) && !LIST_TYPES.has(child.type.name)) {
        out.push(Decoration.node(at, at + child.nodeSize, { class: 'pm-zoom-hidden' }));
        return;
      }
      out.push(Decoration.node(at, at + child.nodeSize, { class: 'pm-zoom-hidden' }));
    });
    if (d > 0 && ITEM_TYPES.has(parent.type.name)) crumbs.push(lineOf(parent));
  }
  // The item's own list's marker stays; its depth is undone, so it sits at the left.
  for (let d = 1; d <= $pos.depth; d++) {
    const node = $pos.node(d);
    if (LIST_TYPES.has(node.type.name) || ITEM_TYPES.has(node.type.name))
      out.push(Decoration.node($pos.before(d), $pos.after(d), { class: 'pm-zoom-path' }));
  }
  const crumb = (view: { dom: HTMLElement }) => {
    const docEl = view.dom.ownerDocument;
    const bar = docEl.createElement('div');
    bar.className = 'pm-zoom-crumb';
    bar.contentEditable = 'false';
    bar.dataset['testid'] = 'zoom-crumb';
    const all = docEl.createElement('button');
    all.type = 'button';
    all.className = 'pm-zoom-all';
    all.textContent = 'Whole Note';
    all.dataset['event'] = 'editor.zoom.out';
    all.addEventListener('mousedown', (event) => event.preventDefault());
    all.addEventListener('click', () => zoomOut());
    bar.append(all);
    for (const words of [...crumbs, lineOf(target)]) {
      const sep = docEl.createElement('span');
      sep.className = 'pm-zoom-sep';
      sep.textContent = '›';
      sep.setAttribute('aria-hidden', 'true');
      const part = docEl.createElement('span');
      part.textContent = words;
      bar.append(sep, part);
    }
    return bar;
  };
  out.push(Decoration.widget(0, crumb, { side: -1, key: `zoom:${crumbs.join('/')}:${lineOf(target)}` }));
  return DecorationSet.create(doc, out);
}

export const ListZoom = Extension.create({
  name: 'listZoom',

  addCommands() {
    return {
      zoomIntoItem:
        (pos?: number) =>
        ({ state, dispatch }) => {
          const at = pos ?? caretItem(state);
          if (at === null || !itemAt(state.doc, at)) return false;
          if (dispatch) {
            const tr = state.tr.setMeta(listZoomKey, { pos: at });
            // The caret goes into the item, if it was outside.
            const sel = state.selection.from;
            const item = state.doc.nodeAt(at)!;
            if (sel <= at || sel >= at + item.nodeSize)
              tr.setSelection(TextSelection.near(state.doc.resolve(at + 2)));
            dispatch(tr);
          }
          return true;
        },
      zoomOut:
        () =>
        ({ state, dispatch }) => {
          if (zoomedItem(state) === null) return false;
          if (dispatch) dispatch(state.tr.setMeta(listZoomKey, { pos: null }));
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      Escape: () => this.editor.commands.zoomOut(),
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin<ZoomState>({
        key: listZoomKey,
        state: {
          init: () => ({ pos: null }),
          apply(tr, value) {
            const meta = tr.getMeta(listZoomKey) as ZoomState | undefined;
            if (meta) return meta;
            if (value.pos === null || !tr.docChanged) return value;
            const mapped = tr.mapping.mapResult(value.pos, 1);
            if (mapped.deleted || !itemAt(tr.doc, mapped.pos)) return { pos: null };
            return { pos: mapped.pos };
          },
        },
        props: {
          decorations(state) {
            const pos = zoomedItem(state);
            return pos === null
              ? null
              : decorations(state, pos, () => editor.commands.zoomOut());
          },
          attributes(state): Record<string, string> {
            return zoomedItem(state) === null ? {} : { 'data-zoomed': 'true' };
          },
        },
        // The caret never goes somewhere hidden: back into the item.
        appendTransaction(_trs, _old, state) {
          const pos = zoomedItem(state);
          if (pos === null) return null;
          const item = state.doc.nodeAt(pos);
          if (!item) return null;
          const { from, to } = state.selection;
          if (from > pos && to < pos + item.nodeSize) return null;
          return state.tr.setSelection(TextSelection.near(state.doc.resolve(pos + 2)));
        },
      }),
    ];
  },
});

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    listZoom: {
      /** Shows only the list item at `pos` (or the caret's) and the items under it. */
      zoomIntoItem: (pos?: number) => ReturnType;
      /** Shows the whole note again. */
      zoomOut: () => ReturnType;
    };
  }
}
