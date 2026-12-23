/** Right-to-left text in a note (A2033): which way each block runs, and that nothing is written. */
import { parseMarkdown, serializeMarkdown } from '@penmoss/core';
import { schema } from '@penmoss/core/schema';
import type { DocJson } from '@penmoss/core/links';
import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { renderBlocks } from '../src/extensions/embed';
import { openEditor, press, select, type } from './support/editor';

const open = (markdown: string) => {
  const { editor } = openEditor((parseMarkdown(markdown).doc.toJSON() as JSONContent).content);
  const blocks = () => [...editor.view.dom.children] as HTMLElement[];
  return { editor, blocks, dirs: () => blocks().map((block) => block.getAttribute('dir')) };
};

describe('text direction (A2033)', () => {
  it('runs each block the way its first letter does', () => {
    const note = open(
      '# ملاحظات\n\nEnglish here.\n\n1234 مرحبا.\n\n- عنصر\n- item\n\n> שלום\n\n> [!note] ملاحظة\n> text\n',
    );
    expect(note.dirs().slice(0, 6)).toEqual(['rtl', null, 'rtl', 'rtl', 'rtl', 'rtl']);
  });

  it('goes by a link’s words too, and leaves code and what isn’t prose alone', () => {
    const note = open('[[حديقة]] is a note\n\n```\nمرحبا\n```\n\n$$\nx\n$$\n\nplain\n');
    expect(note.dirs().slice(0, 4)).toEqual(['rtl', null, null, null]);
  });

  it('marks a left-to-right block that holds right-to-left words', () => {
    const [list, line] = open('- item\n- عنصر\n\nplain\n').blocks();
    expect(list!.getAttribute('dir')).toBeNull();
    expect(list!.classList.contains('pm-bidi')).toBe(true);
    expect(line!.classList.contains('pm-bidi')).toBe(false);
  });

  it('carries on in the empty line after it, until that line has letters of its own', () => {
    const note = open('مرحبا\n');
    const { view } = note.editor;
    select(view, 1 + 'مرحبا'.length);
    press(view, 'Enter');
    expect(note.dirs().slice(0, 2)).toEqual(['rtl', 'rtl']);
    type(view, '12 ');
    expect(note.dirs()[1]).toBe('rtl');
    type(view, 'a');
    expect(note.dirs()[1]).toBeNull();
  });

  it('writes nothing, and marks nothing in a note without such text', () => {
    const markdown = '# ملاحظات\n\n- عنصر\n';
    const { editor } = open(markdown);
    expect(editor.view.dom.hasAttribute('data-rtl')).toBe(true);
    const doc = schema.nodeFromJSON(editor.getJSON());
    expect(serializeMarkdown({ frontmatter: null, doc }).trimEnd()).toBe(markdown.trimEnd());
    const plain = open('# Notes\n\n- item\n').editor.view.dom;
    expect(plain.hasAttribute('data-rtl')).toBe(false);
    expect(plain.querySelector('[dir], .pm-bidi')).toBeNull();
  });

  it('holds where a note is only read', () => {
    const { editor } = open('x');
    const blocks = (parseMarkdown('مرحبا\n\n| أ | b |\n| - | - |\n\nplain').doc.toJSON() as DocJson)
      .content!;
    const drawn = renderBlocks(editor.schema, blocks, document)!;
    expect([...drawn.children].map((block) => block.getAttribute('dir'))).toEqual([
      'rtl',
      'rtl',
      null,
    ]);
  });
});
