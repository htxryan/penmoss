import { describe, expect, it } from 'vitest';
import { docInlineText, isInlineContainer, walkDoc, type DocJson } from '../src/doc-json';

describe('doc-json', () => {
  it('walks in pre-order and prunes subtrees when visit returns false', () => {
    const doc: DocJson = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'a' }] },
        { type: 'codeBlock', content: [{ type: 'text', text: 'skip' }] },
        { type: 'heading', content: [{ type: 'text', text: 'b' }] },
      ],
    };
    const seen: string[] = [];
    walkDoc(doc, (node) => {
      if (node.type) seen.push(node.type);
      if (node.type === 'codeBlock') return false;
      return undefined;
    });
    expect(seen).toEqual(['doc', 'paragraph', 'text', 'codeBlock', 'heading', 'text']);
  });

  it('detects inline containers and extracts direct or recursive inline text', () => {
    const para: DocJson = {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'See ' },
        { type: 'wikilink', attrs: { target: 'Plan', alias: 'The Plan' } },
        { type: 'hardBreak' },
        { type: 'text', text: 'next' },
      ],
    };
    expect(isInlineContainer(para)).toBe(true);
    expect(isInlineContainer({ type: 'doc', content: [para] })).toBe(false);
    expect(docInlineText(para)).toBe('See The Plannext');
    expect(docInlineText(para, { hardBreak: ' ', recurse: true })).toBe('See The Plan next');
    expect(
      docInlineText(para, {
        wikilink: (n) => `[${typeof n.attrs?.['target'] === 'string' ? n.attrs['target'] : ''}]`,
      }),
    ).toBe('See [Plan]next');
  });
});
