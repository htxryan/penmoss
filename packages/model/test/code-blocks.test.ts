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

describe('a base written in a note (PEN-377, B3)', () => {
  it('renames a property in its ```base block, and Undo puts the text back', async () => {
    const { renamePropertyInBaseBlocks, revertBaseEdit } = await import('../src/property-bases');
    const doc = new Y.Doc();
    const yaml = 'filters: status == "Finished"\nviews:\n  - type: table\n    name: Done\n';
    doc.transact(() => {
      code(doc.get(NOTE_ROOT), 'base', yaml);
      code(doc.get(NOTE_ROOT), 'base', 'views: [oops');
    });
    const log = renamePropertyInBaseBlocks(doc, 'status', 'stage')!;
    expect(log.blocks).toHaveLength(1);
    const body = () => JSON.stringify(doc.get(NOTE_ROOT).toDeltaDeep().toJSON());
    expect(body()).toContain('filters: stage');
    expect(revertBaseEdit(doc, log)).toBe(true);
    expect(body()).toContain('filters: status');
    expect(body()).toContain('views: [oops');
    expect(renamePropertyInBaseBlocks(doc, 'nope', 'other')).toBeNull();
  });
});
