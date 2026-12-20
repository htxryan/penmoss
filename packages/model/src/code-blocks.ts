/**
 * A note's code blocks by language (PEN-377): a property's rename reaches the bases written in
 * notes as ```base blocks, as it reaches `.base` files.
 */
import type * as Y from '@y/y';
import { childNodes, nodeDeltaJson, nodeName } from './delta';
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
      if (nodeName(node) === 'codeBlock') {
        const lang: unknown = node.getAttr('language');
        if (typeof lang !== 'string' || lang.trim().toLowerCase() !== wanted) return;
        const text = (nodeDeltaJson(node).children ?? [])
          .map((op) => (typeof op.insert === 'string' ? op.insert : ''))
          .join('');
        const next = rewrite(text);
        if (next === null || next === text) return;
        node.delete(0, text.length);
        node.insert(0, next);
        changed++;
        return;
      }
      for (const child of childNodes(node)) visit(child);
    };
    visit(doc.get(NOTE_ROOT));
  }, origin);
  return changed;
}
