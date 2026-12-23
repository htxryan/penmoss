import { describe, expect, it } from 'vitest';
import { indexFootnotes, nextFootnoteLabel } from '../src/footnotes';
import { parseMarkdown } from '../src/markdown/parse';
import { serializeMarkdown } from '../src/markdown/serialize';
import { legacySyntaxUpgrades } from '../src/markdown/upgrade';
import { schema } from '../src/schema';

const roundTrip = (markdown: string) => serializeMarkdown(parseMarkdown(markdown));
const types = (markdown: string): string[] => {
  const out: string[] = [];
  parseMarkdown(markdown).doc.descendants((node) => {
    out.push(node.type.name);
    return true;
  });
  return out;
};

describe('footnotes (PEN-362)', () => {
  it('reads references and definitions as footnotes and writes them back unchanged', () => {
    const markdown = 'Text[^1] and more[^note].\n\n[^1]: The first.\n\n[^note]: The named one.\n';
    expect(types(markdown)).toEqual(
      expect.arrayContaining(['footnoteReference', 'footnoteDefinition']),
    );
    expect(roundTrip(markdown)).toBe(markdown);
    const doc = parseMarkdown(markdown).doc;
    const labels: string[] = [];
    doc.descendants((node) => {
      if (node.type.name === 'footnoteReference') labels.push(node.attrs['label'] as string);
      return true;
    });
    expect(labels).toEqual(['1', 'note']);
  });

  it('keeps a definition of several paragraphs and a list', () => {
    const markdown = 'A[^1].\n\n[^1]: First paragraph.\n\n    Second paragraph.\n\n    - an item\n';
    expect(roundTrip(markdown)).toBe(markdown);
    const definition = parseMarkdown(markdown).doc.child(1);
    expect(definition.type.name).toBe('footnoteDefinition');
    expect(definition.childCount).toBe(3);
  });

  it('reads a reference with no definition as a footnote, so the Footnotes tab flags it', () => {
    expect(types('See [^missing].\n')).toContain('footnoteReference');
    expect(roundTrip('See [^missing].\n')).toBe('See [^missing].\n');
    const { entries } = indexFootnotes(parseMarkdown('Also[^9] and[^1].\n\n[^1]: One.\n').doc);
    expect(entries.map((entry) => [entry.label, entry.text])).toEqual([
      ['9', null],
      ['1', 'One.'],
    ]);
    // What markdown reads as no reference stays text: code, an escape.
    expect(types('`a[^2]` and \\[^3]\n')).not.toContain('footnoteReference');
    expect(roundTrip('`a[^2]` and \\[^3]\n')).toBe('`a[^2]` and \\[^3]\n');
    // An unclosed fence would swallow the stand-in definitions: the note is read as GFM reads it.
    expect(types('A[^4]\n\n```\ncode\n')).not.toContain('footnoteReference');
    expect(parseMarkdown('A[^4]\n\n```\ncode\n').doc.child(1).textContent).toBe('code');
  });

  it('writes a reference whose definition was deleted as a reference, stably', () => {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [
        schema.text('A'),
        schema.node('footnoteReference', { label: '1' }),
      ]),
    ]);
    const markdown = serializeMarkdown({ frontmatter: null, doc });
    expect(markdown).toBe('A[^1]\n');
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it('reads inline footnotes and keeps their markdown', () => {
    const markdown = 'Text^[an *inline* note with [a link](https://a.b) inside].\n';
    const doc = parseMarkdown(markdown).doc;
    const inline = doc.firstChild!.child(1);
    expect(inline.type.name).toBe('inlineFootnote');
    expect(inline.attrs['markdown']).toBe('an *inline* note with [a link](https://a.b) inside');
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it('keeps ^[…] in text as text (its bracket is escaped, as every bracket in text is)', () => {
    const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('x^[y]')])]);
    const markdown = serializeMarkdown({ frontmatter: null, doc });
    expect(markdown).toBe('x^\\[y]\n');
    expect(types(markdown)).not.toContain('inlineFootnote');
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it('escapes a ^ right before a link so it never opens an inline footnote', () => {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [
        schema.text('2^'),
        schema.text('link', [schema.marks.link.create({ href: 'https://a.b' })]),
      ]),
    ]);
    const markdown = serializeMarkdown({ frontmatter: null, doc });
    expect(markdown).toBe('2\\^[link](https://a.b)\n');
    expect(types(markdown)).not.toContain('inlineFootnote');
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it('balances an inline footnote written with stray brackets', () => {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [
        schema.text('a'),
        schema.node('inlineFootnote', { markdown: 'x ] y [ z\\' }),
      ]),
    ]);
    const markdown = serializeMarkdown({ frontmatter: null, doc });
    const again = parseMarkdown(markdown).doc.firstChild!.child(1);
    expect(again.type.name).toBe('inlineFootnote');
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it('keeps footnotes in a table cell and a heading', () => {
    const markdown = '# Title[^1]\n\n| a | b^[c \\| d] |\n| - | - |\n| 1 | 2 |\n\n[^1]: Note.\n';
    expect(roundTrip(markdown)).toBe(markdown);
    const cell = parseMarkdown(markdown).doc.child(1).child(0).child(1);
    expect(cell.child(1).attrs['markdown']).toBe('c | d');
  });

  it('numbers references by first use, inline footnotes included', () => {
    const doc = parseMarkdown(
      'A[^b] B^[inline] C[^a] D[^b].\n\n[^a]: Alpha.\n\n[^b]: Beta.\n\n[^unused]: Nobody.\n',
    ).doc;
    const index = indexFootnotes(doc);
    expect(index.entries.map((entry) => [entry.number, entry.label, entry.text])).toEqual([
      [1, 'b', 'Beta.'],
      [2, null, 'inline'],
      [3, 'a', 'Alpha.'],
      [null, 'unused', 'Nobody.'],
    ]);
    expect(index.entries[0]!.references).toHaveLength(2);
    expect([...index.numbers.values()]).toEqual([1, 2, 3, 1]);
  });

  it('picks the next free number for a new footnote', () => {
    const doc = parseMarkdown('A[^1] B[^3].\n\n[^1]: x\n\n[^3]: y\n').doc;
    expect(nextFootnoteLabel(doc)).toBe('2');
  });
});

describe('hidden comments (PEN-366)', () => {
  it('reads an inline comment and writes it back unchanged', () => {
    const markdown = 'Visible %%hidden *not emphasis*%% visible.\n';
    const node = parseMarkdown(markdown).doc.firstChild!.child(1);
    expect(node.type.name).toBe('hiddenComment');
    expect(node.attrs['text']).toBe('hidden *not emphasis*');
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it('keeps an inline comment across a line break in its paragraph', () => {
    const markdown = 'Start %%one\ntwo%% end.\n';
    expect(parseMarkdown(markdown).doc.firstChild!.child(1).attrs['text']).toBe('one\ntwo');
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it('reads a block comment, blank lines included', () => {
    const markdown = 'Before.\n\n%%\nLine one\n\nLine three\n%%\n\nAfter.\n';
    const block = parseMarkdown(markdown).doc.child(1);
    expect(block.type.name).toBe('commentBlock');
    expect(block.textContent).toBe('Line one\n\nLine three');
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it('keeps a block comment inside a list item and a quote', () => {
    const list = '- item\n\n  %%\n  hidden\n  %%\n';
    expect(roundTrip(list)).toBe(list);
    const quote = '> %%\n> hidden\n> %%\n';
    expect(roundTrip(quote)).toBe(quote);
    expect(parseMarkdown(quote).doc.firstChild!.firstChild!.type.name).toBe('commentBlock');
  });

  it('keeps a comment that is never closed as written', () => {
    const block = 'Text.\n\n%%\nnever closed\n';
    expect(roundTrip(block)).toBe(block);
    expect(types(block)).not.toContain('commentBlock');
    const inline = 'A %%never closed.\n';
    expect(types(inline)).not.toContain('hiddenComment');
    expect(roundTrip(inline)).toBe(inline);
  });

  it('adds no closing line to a comment never closed in a list item or a footnote', () => {
    for (const markdown of [
      '- %%\n- b\n- %%\n',
      '[^1]: %%\n\n[^2]: %%\n',
      '- a\n\n  %%\n  hidden\n\n  still hidden\n',
    ]) {
      expect(roundTrip(markdown)).toBe(markdown);
    }
    expect(roundTrip('- %%\n\n- b\n')).not.toContain('%%\n\n\n');
    expect(roundTrip('***\n\n[^1]: %%\n\n[^2]: %%\n\n[^note]: %%\n')).toBe(
      '***\n\n[^1]: %%\n\n[^2]: %%\n\n[^note]: %%\n',
    );
  });

  it('keeps a lone %% in text as written', () => {
    for (const value of ['100%% sure', '%%', 'x%', 'a %%% b']) {
      const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text(value)])]);
      const markdown = serializeMarkdown({ frontmatter: null, doc });
      expect(markdown).toBe(`${value}\n`);
      expect(types(markdown)).not.toContain('hiddenComment');
      expect(roundTrip(markdown)).toBe(markdown);
    }
  });

  it('reads %%…%% typed as text as a comment, as Obsidian does, keeping its bytes', () => {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [schema.text('a %%b%% c')]),
    ]);
    const markdown = serializeMarkdown({ frontmatter: null, doc });
    expect(markdown).toBe('a %%b%% c\n');
    expect(types(markdown)).toContain('hiddenComment');
  });

  it('writes a comment beside text with % at its edges so both survive', () => {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [
        schema.text('50%'),
        schema.node('hiddenComment', { text: 'note' }),
        schema.text('%x'),
      ]),
    ]);
    const markdown = serializeMarkdown({ frontmatter: null, doc });
    const again = parseMarkdown(markdown).doc.firstChild!;
    expect(again.childCount).toBe(3);
    expect(again.child(1).attrs['text']).toBe('note');
    expect(again.child(0).text).toBe('50%');
    expect(again.child(2).text).toBe('%x');
  });

  it('keeps a comment in a table cell, with a pipe', () => {
    const markdown = '| a %%b \\| c%% |\n| - |\n';
    const cell = parseMarkdown(markdown).doc.firstChild!.child(0).child(0);
    expect(cell.child(1).attrs['text']).toBe('b | c');
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it('writes a block comment whose text has a line of %% so it stays one block', () => {
    const doc = schema.node('doc', null, [
      schema.node('commentBlock', null, [schema.text('a\n%%\nb')]),
    ]);
    const markdown = serializeMarkdown({ frontmatter: null, doc });
    expect(parseMarkdown(markdown).doc.childCount).toBe(1);
    expect(roundTrip(markdown)).toBe(markdown);
  });
});

describe('upgrading footnotes and comments written before (PEN-362, PEN-366)', () => {
  it('turns raw footnotes and %% text into footnotes and comments, bytes unchanged', () => {
    const raw = schema.node('doc', null, [
      schema.node('paragraph', null, [
        schema.text('A claim'),
        schema.node('rawInline', { markdown: '[^1]' }),
        schema.text(' and %%a note%% with '),
        schema.node('wikilink', { noteId: 'N1', target: 'Other', heading: null, alias: null }),
      ]),
      schema.node('paragraph', null, [schema.text('Plain.')]),
      schema.node('rawMarkdown', null, [schema.text('[^1]: The source.')]),
    ]);
    const before = serializeMarkdown({ frontmatter: null, doc: raw });
    const upgrades = legacySyntaxUpgrades(raw);
    expect(upgrades.map((upgrade) => upgrade.index)).toEqual([0, 2]);
    let doc = raw;
    for (const { index, block } of upgrades) {
      const children: (typeof doc)[] = [];
      doc.forEach((child, _offset, at) => children.push(at === index ? block : child));
      doc = schema.node('doc', null, children);
    }
    expect(serializeMarkdown({ frontmatter: null, doc })).toBe(before);
    const names: string[] = [];
    doc.descendants((node) => {
      names.push(node.type.name);
      if (node.type.name === 'wikilink') expect(node.attrs['noteId']).toBe('N1');
      return true;
    });
    expect(names).toEqual(
      expect.arrayContaining(['footnoteReference', 'hiddenComment', 'footnoteDefinition']),
    );
  });

  it('changes nothing in a note with nothing to upgrade', () => {
    const doc = parseMarkdown('Text with [^1] and 50%.\n').doc;
    expect(legacySyntaxUpgrades(doc)).toEqual([]);
  });
});
