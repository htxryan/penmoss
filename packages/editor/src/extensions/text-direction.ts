/**
 * Right-to-left text (A2033): a block of the note runs the way its first letter does, so an Arabic
 * or Hebrew paragraph starts at the right, with its bullets, quote line and full stops where its
 * reader looks for them. Nothing is written to the note: Markdown has no direction, and every
 * device works out the same one.
 *
 * A top-level block takes one direction, all of a list or a callout together, as its markers are
 * on one side. One with no letters yet (the line Enter just made) goes on as the block before it.
 * Inside a block holding right-to-left words, each line still orders its own words
 * (`pm-bidi`, body.css).
 *
 * Each block is read once: ProseMirror keeps the node of a block nothing changed in. A note with
 * no right-to-left letter gets no decorations at all.
 */
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

const LETTER = /\p{L}/u;
const RIGHT_TO_LEFT =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}\p{Script=Hanifi_Rohingya}]/u;

interface Bidi {
  /** The way the first letter runs; null with no letters, or in a block that is not prose. */
  readonly dir: 'ltr' | 'rtl' | null;
  /** Whether any of it runs right to left. */
  readonly mixed: boolean;
}

const NONE: Bidi = { dir: null, mixed: false };
const known = new WeakMap<PMNode, Bidi>();

/** The words of a block, in order: its prose, and what its links to notes are called. */
function wordsOf(block: PMNode): string {
  let words = '';
  block.descendants((node) => {
    if (node.type.spec.code) return false;
    if (node.isText) words += node.text;
    else if (node.type.name === 'wikilink') {
      words += ` ${String(node.attrs['alias'] ?? node.attrs['target'] ?? '')} `;
    } else if (node.isBlock) words += ' ';
    return true;
  });
  return words;
}

function bidiOf(block: PMNode): Bidi {
  if (block.isAtom || block.type.spec.code) return NONE;
  let bidi = known.get(block);
  if (!bidi) {
    const title = block.type.name === 'callout' ? String(block.attrs['title'] ?? '') : '';
    const words = `${title} ${wordsOf(block)}`;
    const first = LETTER.exec(words)?.[0];
    const dir = first === undefined ? null : RIGHT_TO_LEFT.test(first) ? 'rtl' : 'ltr';
    bidi = { dir, mixed: dir !== null && RIGHT_TO_LEFT.test(words) };
    known.set(block, bidi);
  }
  return bidi;
}

/** What each top-level block that holds or follows right-to-left text is marked with. */
export function blockDirections(doc: PMNode): Map<number, Record<string, string>> {
  const marks = new Map<number, Record<string, string>>();
  let running: 'ltr' | 'rtl' = 'ltr';
  doc.forEach((block, _offset, index) => {
    const { dir, mixed } = bidiOf(block);
    running = dir ?? running;
    const rtl = running === 'rtl' && !block.isAtom && !block.type.spec.code;
    if (!rtl && !mixed) return;
    marks.set(index, { ...(rtl ? { dir: 'rtl' } : {}), ...(mixed ? { class: 'pm-bidi' } : {}) });
  });
  return marks;
}

function decorate(doc: PMNode): DecorationSet {
  const marks = blockDirections(doc);
  if (marks.size === 0) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  doc.forEach((block, offset, index) => {
    const attrs = marks.get(index);
    if (attrs) decorations.push(Decoration.node(offset, offset + block.nodeSize, attrs));
  });
  return DecorationSet.create(doc, decorations);
}

/** Whether the text at `node` runs right to left, where the left arrow goes on through it. */
export const runsRightToLeft = (node: Node): boolean =>
  (node instanceof Element ? node : node.parentElement)?.closest('[dir]')?.getAttribute('dir') ===
  'rtl';

export const TextDirection = Extension.create({
  // `textDirection` is TipTap's own, which marks every node or none.
  name: 'blockDirection',

  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>('penmossTextDirection');
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_config, state) => decorate(state.doc),
          apply: (tr, previous, _old, state) => (tr.docChanged ? decorate(state.doc) : previous),
        },
        props: {
          decorations: (state) => key.getState(state),
          // Room for symbols and chevrons on the side a right-to-left line starts.
          attributes: (state): Record<string, string> =>
            key.getState(state) === DecorationSet.empty ? {} : { 'data-rtl': '' },
        },
      }),
    ];
  },
});
