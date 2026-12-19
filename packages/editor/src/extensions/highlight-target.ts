/**
 * Temporary node highlight (heading & task jumps, PEN-214): applies `pm-heading-target` via a
 * ProseMirror node decoration so ProseMirror's DOMObserver never reverts the highlight class.
 */
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

const highlightTargetKey = new PluginKey<DecorationSet>('penmossHighlightTarget');

export const HighlightTarget = Extension.create({
  name: 'highlightTarget',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: highlightTargetKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, prev) {
            const meta = tr.getMeta(highlightTargetKey) as number | null | undefined;
            if (meta === null) return DecorationSet.empty;
            if (typeof meta === 'number') {
              const node = tr.doc.nodeAt(meta);
              if (!node) return DecorationSet.empty;
              return DecorationSet.create(tr.doc, [
                Decoration.node(meta, meta + node.nodeSize, { class: 'pm-heading-target' }),
              ]);
            }
            return prev.map(tr.mapping, tr.doc);
          },
        },
        props: {
          decorations(state) {
            return highlightTargetKey.getState(state) ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});

/** Highlights the block node starting at `pos` with `pm-heading-target`, or clears it on `null`. */
export function highlightTargetNode(editor: Editor, pos: number | null): void {
  if (editor.isDestroyed) return;
  const { view } = editor;
  view.dispatch(view.state.tr.setMeta(highlightTargetKey, pos).setMeta('addToHistory', false));
}
