import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { rewriteCodeBlocks } from '../src/code-blocks';
import { NOTE_ROOT } from '../src/replica';

function code(parent: Y.Node, language: string | null, text: string) {
  const node = new Y.Node('codeBlock');
  parent.push([node]);
  if (language !== null) node.setAttr('language', language);
  node.insert(0, text);
  return node;
}

const blocks = (doc: Y.Doc) =>
  JSON.stringify(doc.get(NOTE_ROOT).toDeltaDeep().toJSON()).match(/"insert":"[^"]*"/g);

describe('code blocks by language (PEN-377)', () => {
  it('rewrites only the blocks of that language, nested ones too, in one transaction', () => {
    const doc = new Y.Doc();
    doc.transact(() => {
      const root = doc.get(NOTE_ROOT);
      code(root, 'base', 'filters: status');
      code(root, 'js', 'status');
      const quote = new Y.Node('blockquote');
      root.push([quote]);
      code(quote, ' Base ', 'order: [status]');
      code(root, null, 'status');
    });
    let updates = 0;
    doc.on('update', () => updates++);
    const changed = rewriteCodeBlocks(doc, 'base', (text) =>
      text.includes('status') ? text.replaceAll('status', 'stage') : null,
    );
    expect(changed).toBe(2);
    expect(updates).toBe(1);
    expect(blocks(doc)).toEqual([
      '"insert":"filters: stage"',
      '"insert":"status"',
      '"insert":"order: [stage]"',
      '"insert":"status"',
    ]);
    expect(rewriteCodeBlocks(doc, 'base', () => null)).toBe(0);
  });
});
