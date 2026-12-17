/**
 * A note's code blocks by language (PEN-377): a property's rename reaches the bases written in
 * notes as ```base blocks, as it reaches `.base` files.
 */
import * as Y from '@y/y';
import type { DeltaJson } from './delta';
import { NOTE_ROOT } from './replica';

/**
 * Rewrites the text of each code block whose language is `language` (case and spaces ignored),
 * in one transaction: `rewrite` gives its new text, or null to leave it. Returns how many changed.
 */
export function rewriteCodeBlocks(
  doc: Y.Doc,
  language: string,
  rewrite: (text: string) => string | null,
  origin: unknown = null,
): number {
  const wanted = language.trim().toLowerCase();
  let changed = 0;
  doc.transact(() => {
    const visit = (node: Y.Node) => {
      const delta = node.toDelta().toJSON() as DeltaJson;
      if ((node as { name?: unknown }).name === 'codeBlock') {
        const lang: unknown = node.getAttr('language');
        if (typeof lang !== 'string' || lang.trim().toLowerCase() !== wanted) return;
        const text = (delta.children ?? [])
          .map((op) => (typeof op.insert === 'string' ? op.insert : ''))
          .join('');
        const next = rewrite(text);
        if (next === null || next === text) return;
        node.delete(0, text.length);
        node.insert(0, next);
        changed++;
        return;
      }
      let index = 0;
      for (const op of delta.children ?? []) {
        if (typeof op.insert === 'string') index += op.insert.length;
        else if (Array.isArray(op.insert)) {
          for (let i = 0; i < op.insert.length; i++, index++) {
            const child: unknown = node.get(index);
            if (child instanceof Y.Node) visit(child);
          }
        }
      }
    };
    visit(doc.get(NOTE_ROOT));
  }, origin);
  return changed;
}
