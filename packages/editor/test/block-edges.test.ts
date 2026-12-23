import { parseMarkdown, serializeMarkdown } from '@penmoss/core';
import { schema } from '@penmoss/core/schema';
import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { EDITOR_COMMANDS } from '../src/commands';
import { openEditor, press, type } from './support/editor';

const TABLE = '| h | k |\n| - | - |\n| c | last |';

function open(markdown: string) {
  const collab = openEditor((parseMarkdown(markdown).doc.toJSON() as JSONContent).content);
  const { editor } = collab;
  editor.view.focus();
  return {
    ...collab,
    /** The caret just after (or, with `start`, just before) the first `text`. */
    caret(text: string, start = false) {
      let at = -1;
      editor.state.doc.descendants((node, pos) => {
        if (at < 0 && node.isText && node.text!.includes(text))
          at = pos + node.text!.indexOf(text) + (start ? 0 : text.length);
      });
      editor.commands.setTextSelection(at);
    },
    key: (key: string, modifiers = {}) => press(editor.view, key, modifiers),
    type: (text: string) => type(editor.view, text),
    markdown: () =>
      serializeMarkdown({
        frontmatter: null,
        doc: schema.nodeFromJSON(editor.getJSON()),
      }).trimEnd(),
  };
}

describe('the caret beside a table (A2022)', () => {
  it('goes into the table with Delete above it, and nothing is replaced', () => {
    const note = open(`before\n\n${TABLE}\n\nafter`);
    note.caret('before');
    note.key('Delete');
    note.type('n');
    expect(note.markdown()).toBe('before\n\n| nh | k |\n| - | - |\n| c | last |\n\nafter');
  });

  it('goes into the last cell with Backspace under it', () => {
    const note = open(`before\n\n${TABLE}\n\nafter`);
    note.caret('after', true);
    note.key('Backspace');
    note.type('n');
    expect(note.markdown()).toBe('before\n\n| h | k |\n| - | - |\n| c | lastn |\n\nafter');
  });

  it('takes an empty line away on the way in', () => {
    const note = open(`${TABLE}\n\nx\n\nafter`);
    note.caret('x');
    const { from } = note.editor.state.selection;
    note.editor.commands.deleteRange({ from: from - 1, to: from });
    note.key('Backspace');
    note.type('n');
    expect(note.markdown()).toBe('| h | k |\n| - | - |\n| c | lastn |\n\nafter');
    expect(note.editor.state.doc.childCount).toBe(2);
  });

  it('goes in with the left and right arrows, and leaves other blocks to the browser', () => {
    const note = open(`before\n\n${TABLE}\n\nafter\n\nlast line`);
    note.caret('before');
    expect(note.key('ArrowRight')).toBe(true);
    note.type('n');
    note.caret('after', true);
    expect(note.key('ArrowLeft')).toBe(true);
    note.type('m');
    expect(note.markdown()).toContain('| nh | k |\n| - | - |\n| c | lastm |');
    note.caret('after');
    expect(note.key('ArrowRight')).toBe(false);
    note.caret('befo');
    expect(note.key('ArrowRight')).toBe(false);
  });
});

describe('Delete at the end of a line above a list (A2022)', () => {
  it.each([
    ['- one\n- two', 'beforeone\n\n- two'],
    ['- one', 'beforeone'],
    ['- one\n  - under\n- two', 'beforeone\n\n- under\n- two'],
    ['1. one\n   - under\n2. two', 'beforeone\n\n- under\n\n1. two'],
    ['- [x] one\n- [ ] two', 'beforeone\n\n- [ ] two'],
    ['- **one** [[Dune]]\n- two', 'before**one** [[Dune]]\n\n- two'],
  ])('joins the first item’s text: %s', (list, joined) => {
    const note = open(`before\n\n${list}\n\nafter`);
    note.caret('before');
    note.key('Delete');
    expect(note.markdown()).toBe(`${joined}\n\nafter`);
    note.type('N');
    expect(note.markdown()).toMatch(/^beforeN/);
  });

  it('joins an item to its own nested list', () => {
    const note = open('- one\n  - two\n  - three\n- four');
    note.caret('one');
    note.key('Delete');
    expect(note.markdown()).toBe('- onetwo\n  - three\n- four');
  });
});

describe('the quote key (A2022)', () => {
  const quote = EDITOR_COMMANDS.find((command) => command.id === 'editor.blockquote')!;

  it('quotes a list whole, takes the quote away again, and is never Bold', () => {
    const note = open('- one\n- two');
    note.caret('one');
    note.key('B', { ctrlKey: true, shiftKey: true, keyCode: 66 });
    expect(note.markdown()).toBe('> - one\n> - two');
    quote.run({ editor: note.editor });
    expect(note.markdown()).toBe('- one\n- two');
  });

  it('does nothing in a cell', () => {
    const note = open(TABLE);
    note.editor.commands.setTextSelection({ from: 3, to: 4 });
    note.key('B', { ctrlKey: true, shiftKey: true, keyCode: 66 });
    expect(quote.run({ editor: note.editor })).toBe(true);
    expect(note.markdown()).toBe(TABLE);
  });

  it('quotes a paragraph and takes it out', () => {
    const note = open('one\n\ntwo');
    note.caret('one');
    quote.run({ editor: note.editor });
    expect(note.markdown()).toBe('> one\n\ntwo');
    quote.run({ editor: note.editor });
    expect(note.markdown()).toBe('one\n\ntwo');
  });
});

describe('a divider in a cell (A2022)', () => {
  it('leaves the table whole', () => {
    const note = open(TABLE);
    note.caret('last');
    note.key('Enter');
    note.type('---');
    note.editor.commands.setHorizontalRule();
    expect(note.markdown()).toBe(`${TABLE}\n| | --- |`);
  });

  it('is still typed on a line of its own', () => {
    const note = open('');
    note.type('---');
    // First in a note it is written so, or it would open the frontmatter.
    expect(note.markdown()).toBe('***');
  });
});

describe('marks as they are typed (A2022)', () => {
  it.each([
    ['2 * 3 * 4', '2 * 3 * 4'],
    ['a == b == c', 'a == b == c'],
    ['x ** y ** z', 'x ** y ** z'],
    ['~~ no ~~ ', '~~ no ~~'],
    ['snake_case_name', 'snake_case_name'],
  ])('leaves %s as typed', (typed) => {
    const note = open('');
    note.type(typed);
    expect(note.editor.getText()).toBe(typed);
    expect(note.editor.getHTML()).not.toMatch(/<(em|strong|s|mark)\b/);
  });

  it.each([
    ['*a* b', '*a* b'],
    ['**a b** c', '**a b** c'],
    ['(*see below*)', '(*see below*)'],
    ['“**really**”', '“**really**”'],
    ['~~a~~ ==b==', '~~a~~ ==b=='],
    ['__a__ _b_', '**a** *b*'],
  ])('marks %s', (typed, markdown) => {
    const note = open('');
    note.type(typed);
    expect(note.markdown()).toBe(markdown);
    expect(note.editor.getText()).not.toMatch(/[*_~=]/);
  });
});

describe('a numbered list typed with a bracket (A2022)', () => {
  it('is a list, from the number typed', () => {
    const note = open('');
    note.type('3) three');
    expect(note.markdown()).toBe('3. three');
  });
});

describe('Enter over a selection from one item into another (A2022)', () => {
  const over = (markdown: string, from: string, to: string) => {
    const note = open(markdown);
    note.caret(from);
    const start = note.editor.state.selection.from;
    note.caret(to, true);
    note.editor.commands.setTextSelection({ from: start, to: note.editor.state.selection.from });
    note.key('Enter');
    note.type('N');
    return note.markdown();
  };

  it.each([
    ['- one two\n- three four', 'one', ' four', '- one\n- N four'],
    ['1. one two\n   1. three four\n2. five', 'one', ' four', '1. one\n2. N four\n3. five'],
    ['- [x] one two\n- [ ] three four', 'one', ' four', '- [x] one\n- [ ] N four'],
    ['> one two\n\n- three four', 'one', ' four', '> one\n>\n> N four'],
    ['one two\n\n1. three four\n2. five', 'one', ' four', 'one\n\nN four\n\n1. five'],
  ])('splits %j', (markdown, from, to, after) => {
    expect(over(markdown, from, to)).toBe(after);
  });
});

describe('undo after something alone on the first line (A2022)', () => {
  it.each(['$a$', '%%a%%', '^[a]'])('takes %s away again', (typed) => {
    const note = open('');
    note.type(typed);
    expect(note.editor.state.doc.firstChild!.firstChild!.isAtom).toBe(true);
    for (let i = 0; i < 6; i += 1) note.undo();
    expect(note.editor.state.doc.textContent).toBe('');
    expect(note.editor.state.doc.firstChild!.childCount).toBe(0);
  });
});

describe('inserting where a block can’t go (A2022)', () => {
  const insert = (id: string) =>
    EDITOR_COMMANDS.find((command) => command.id === `editor.insert.${id}`)!;

  it('puts a formula block after the table, not in its cell', () => {
    const note = open(`${TABLE}\n\nafter`);
    note.caret('last');
    expect(insert('blockMath').run({ editor: note.editor })).toBe(true);
    const types = note.editor.state.doc.children.map((node) => node.type.name);
    expect(types).toEqual(['table', 'blockMath', 'paragraph']);
  });

  it('puts no formula in code', () => {
    const note = open('```js\nlet x;\n```');
    note.caret('let x;');
    expect(insert('inlineMath').run({ editor: note.editor })).toBe(false);
    expect(note.markdown()).toBe('```js\nlet x;\n```');
  });
});
