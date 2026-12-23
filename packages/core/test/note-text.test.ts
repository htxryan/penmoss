import { describe, expect, it } from 'vitest';
import type { DocJson } from '../src/doc-json';
import { outsideLinks, extractLinks } from '../src/links';
import { capNoteText, MAX_NOTE_TEXT_BYTES } from '../src/search';
import { bodyExcerpt, noteText } from '../src/search/note-text';

const bytes = (text: string) => new TextEncoder().encode(text).length;

describe('capNoteText (T40 P6, FD4)', () => {
  it('keeps text under the cap as it is', () => {
    expect(capNoteText('hello')).toBe('hello');
    const exact = 'a'.repeat(MAX_NOTE_TEXT_BYTES);
    expect(capNoteText(exact)).toBe(exact);
  });

  it('cuts longer text to the cap', () => {
    const long = 'a'.repeat(MAX_NOTE_TEXT_BYTES + 10);
    expect(capNoteText(long)).toHaveLength(MAX_NOTE_TEXT_BYTES);
  });

  it('never cuts inside a character', () => {
    // 'é' is two bytes and '😀' four: a cut inside either drops the whole character.
    expect(capNoteText('aé', 2)).toBe('a');
    expect(capNoteText('a😀', 4)).toBe('a');
    expect(capNoteText('a😀', 5)).toBe('a😀');
    const mixed = 'é'.repeat(MAX_NOTE_TEXT_BYTES);
    const cut = capNoteText(mixed);
    expect(bytes(cut)).toBeLessThanOrEqual(MAX_NOTE_TEXT_BYTES);
    expect(cut).toBe('é'.repeat(MAX_NOTE_TEXT_BYTES / 2));
  });
});

const text = (value: string): DocJson => ({ type: 'text', text: value });
const link = (target: string, attrs: Record<string, unknown> = {}): DocJson => ({
  type: 'wikilink',
  // As the replica's JSON has it: a node with nothing in it has an empty `content`.
  content: [],
  attrs: { noteId: null, target, heading: null, alias: null, ...attrs },
});
const p = (...content: DocJson[]): DocJson => ({ type: 'paragraph', content });
const code = (language: string | null, value: string): DocJson => ({
  type: 'codeBlock',
  attrs: { language },
  content: [text(value)],
});
const doc = (...content: DocJson[]): DocJson => ({ type: 'doc', content });

describe('noteText', () => {
  it('reads a link as the words it shows, where they stand', () => {
    const body = doc(
      p(text('Ask '), link('Bob Smith'), text(' about '), link('Trip', { alias: 'the trip' })),
      p(link('Plan', { heading: 'Goals' })),
    );
    expect(noteText(body)).toBe('Ask Bob Smith about the trip\nPlan › Goals');
  });

  it('reads a formula and a file, parts the words around a line break, and skips the hidden', () => {
    const body = doc(
      p(text('One'), { type: 'hardBreak' }, text('two')),
      p({ type: 'inlineMath', attrs: { latex: 'E=mc^2' } }),
      p({ type: 'attachment', attrs: { href: 'attachments/a.pdf', name: 'Lease.pdf' } }),
      p(text('Shown'), { type: 'hiddenComment', attrs: { text: 'secret' } }),
      p(),
    );
    expect(noteText(body)).toBe('One two\nE=mc^2\nLease.pdf\nShown');
  });

  it('reads each block of a list and a table on its own line', () => {
    const body = doc(
      { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('Milk'))] }] },
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', content: [text('A1')] },
              { type: 'tableCell', content: [link('Bob')] },
            ],
          },
        ],
      },
    );
    expect(noteText(body)).toBe('Milk\nA1\nBob');
  });
});

describe('bodyExcerpt', () => {
  it('is the prose: no base, diagram, kept markdown or hidden comment', () => {
    const body = doc(
      code('base', 'filters:\n  and: []'),
      p(text('Books I '), link('Reading', { alias: 'read' })),
      code('mermaid', 'graph TD; A-->B'),
      { type: 'rawMarkdown', content: [text('<!-- TBLFM: @2$1=1 -->')] },
      { type: 'commentBlock', content: [text('not for show')] },
      code('js', 'let a = 1;'),
    );
    expect(bodyExcerpt(body)).toBe('Books I read let a = 1;');
    expect(noteText(body)).toContain('graph TD');
  });

  it('says what a note of only a base or a diagram holds, and nothing for an empty one', () => {
    expect(bodyExcerpt(doc(code('base', 'views: []')))).toBe('Base');
    expect(bodyExcerpt(doc(code('Mermaid', 'graph TD')))).toBe('Diagram');
    expect(bodyExcerpt(doc(p()))).toBe('');
  });

  it('is one line of at most 200 characters', () => {
    const long = bodyExcerpt(doc(...Array.from({ length: 80 }, () => p(text('word  word')))));
    expect(long).toHaveLength(200);
    expect(long).not.toMatch(/\s\s|\n/);
  });
});

describe('outsideLinks', () => {
  it('blanks the words links show and moves nothing', () => {
    const body = doc(p(text('Bob met '), link('Bob'), text(' and Bob')));
    const out = outsideLinks(noteText(body), extractLinks(body));
    expect(out).toHaveLength(noteText(body).length);
    expect(out.match(/Bob/g)).toHaveLength(2);
  });
});
