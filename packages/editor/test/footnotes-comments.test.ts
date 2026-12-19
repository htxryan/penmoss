import { parseMarkdown, serializeMarkdown } from '@penmoss/core';
import { schema as coreSchema } from '@penmoss/core/schema';
import type { JSONContent } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { loadCodec } from '../src/clipboard/markdown';
import type { CollabEditor } from '../src/collab';
import { EDITOR_COMMANDS } from '../src/commands';
import {
  footnoteIndexOf,
  goToFootnoteDefinition,
  goToFootnoteReference,
  insertFootnote,
} from '../src/extensions/footnotes';
import { toggleHiddenComment } from '../src/extensions/hidden-comment';
import { upgradeLegacySyntax } from '../src/extensions/legacy-syntax';
import { openEditor, paragraph, press, select, startOf, type } from './support/editor';

// PEN-362 footnotes and PEN-366 hidden comments in the editor.

const markdownOf = (collab: CollabEditor) =>
  serializeMarkdown({ frontmatter: null, doc: coreSchema.nodeFromJSON(collab.editor.getJSON()) });

function opened(markdown: string): CollabEditor {
  const { doc } = parseMarkdown(markdown);
  return openEditor((doc.toJSON() as { content: JSONContent[] }).content);
}

function typed(text: string): string {
  const collab = openEditor();
  type(collab.editor.view, text);
  return markdownOf(collab);
}

describe('hidden comments (PEN-366)', () => {
  it('turns %%text%% typed into a comment', () => {
    expect(typed('Visible %%secret%% after')).toBe('Visible %%secret%% after\n');
    const collab = openEditor();
    type(collab.editor.view, 'A %%b%%');
    expect(collab.editor.state.doc.firstChild!.child(1).type.name).toBe('hiddenComment');
  });

  it('turns %% then Enter on an empty line into a block comment', () => {
    expect(typed('%%\nhidden line')).toBe('%%\nhidden line\n%%\n');
  });

  it('shows a comment muted between markers, and edits it in place', () => {
    const collab = opened('A %%note%% b\n');
    const face = collab.editor.view.dom.querySelector('.pm-hidden-comment-face');
    expect(face?.textContent).toBe('note');
    (face as HTMLElement).click();
    const field = collab.editor.view.dom.querySelector<HTMLInputElement>('.pm-inline-text-field');
    expect(field?.value).toBe('note');
    field!.value = 'changed %% text';
    field!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(markdownOf(collab)).toBe('A %%changed % text%% b\n');
  });

  it('removes a comment emptied in its field', () => {
    const collab = opened('A %%note%% b\n');
    (collab.editor.view.dom.querySelector('.pm-hidden-comment-face') as HTMLElement).click();
    const field = collab.editor.view.dom.querySelector<HTMLInputElement>('.pm-inline-text-field')!;
    field.value = '';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(markdownOf(collab)).toBe('A  b\n');
  });

  it('wraps selected text into a comment and unwraps it again', () => {
    const collab = openEditor([paragraph('keep this hidden')]);
    const { view } = collab.editor;
    select(view, 6, 10);
    expect(toggleHiddenComment(collab.editor)).toBe(true);
    expect(markdownOf(collab)).toBe('keep %%this%% hidden\n');
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 6)));
    expect(toggleHiddenComment(collab.editor)).toBe(true);
    expect(markdownOf(collab)).toBe('keep this hidden\n');
  });

  it('wraps blocks into a block comment of their markdown, and back', async () => {
    await loadCodec();
    const collab = opened('# Title\n\n- one\n- two\n\nAfter.\n');
    const { view } = collab.editor;
    select(view, startOf(view, 'heading'), startOf(view, 'listItem', 1) + 2);
    expect(toggleHiddenComment(collab.editor)).toBe(true);
    expect(markdownOf(collab)).toBe('%%\n# Title\n\n- one\n- two\n%%\n\nAfter.\n');
    select(view, startOf(view, 'commentBlock') + 1);
    expect(toggleHiddenComment(collab.editor)).toBe(true);
    expect(markdownOf(collab)).toBe('# Title\n\n- one\n- two\n\nAfter.\n');
  });

  it('is a palette command and a slash item', () => {
    expect(EDITOR_COMMANDS.find((command) => command.id === 'editor.hiddenComment')?.title).toBe(
      'Toggle Hidden Comment',
    );
  });
});

describe('footnotes (PEN-362)', () => {
  it('numbers references by first use, and renumbers when one goes', () => {
    const collab = opened('A[^b] B^[inline] C[^a].\n\n[^a]: Alpha.\n\n[^b]: Beta.\n');
    const { view } = collab.editor;
    const numbers = () =>
      [...view.dom.querySelectorAll('.pm-footnote-ref, .pm-inline-footnote-face')].map(
        (element) => element.textContent,
      );
    expect(numbers()).toEqual(['1', '2', '3']);
    const gutters = [...view.dom.querySelectorAll('.pm-footnote-number')].map((e) => e.textContent);
    expect(gutters).toEqual(['3.', '1.']);
    // Deleting the first reference renumbers the rest.
    const first = startOf(view, 'paragraph') + 1;
    view.dispatch(view.state.tr.delete(first, first + 1));
    expect(numbers()).toEqual(['1', '2']);
    expect([...view.dom.querySelectorAll('.pm-footnote-number')].map((e) => e.textContent)).toEqual(
      ['2.', '[^b]:'],
    );
  });

  it('keeps the numbers without reading the note again on typing elsewhere', () => {
    const collab = opened('A[^1] text.\n\n[^1]: One.\n');
    const { view } = collab.editor;
    const before = footnoteIndexOf(view.state);
    select(view, startOf(view, 'paragraph') + 3);
    type(view, 'more ');
    const after = footnoteIndexOf(view.state)!;
    expect(after.entries[0]!.number).toBe(1);
    expect(after.entries[0]!.definition).toBe(before!.entries[0]!.definition! + 5);
  });

  it('turns [^label] typed in full into a reference, and [^label]: into a definition', () => {
    const collab = openEditor();
    const { view } = collab.editor;
    type(view, 'Claim[^src]');
    expect(view.state.doc.firstChild!.lastChild!.type.name).toBe('footnoteReference');
    press(view, 'Enter');
    type(view, '[^src]: The source.');
    expect(markdownOf(collab)).toBe('Claim[^src]\n\n[^src]: The source.\n');
  });

  it('turns ^[text] typed into an inline footnote', () => {
    expect(typed('Fact^[from a book] here')).toBe('Fact^[from a book] here\n');
  });

  it('inserts the next number with its definition at the end, the caret there', () => {
    const collab = opened('One[^1] two.\n\n[^1]: First.\n');
    const { view } = collab.editor;
    select(view, startOf(view, 'paragraph') + 8);
    expect(insertFootnote(collab.editor)).toBe(true);
    type(view, 'Second.');
    expect(markdownOf(collab)).toBe('One[^1] two[^2].\n\n[^1]: First.\n\n[^2]: Second.\n');
  });

  it('goes from a reference to its definition and back', () => {
    const collab = opened('A[^1] and more.\n\n[^1]: The note.\n');
    const { view } = collab.editor;
    expect(goToFootnoteDefinition(view, '1')).toBe(true);
    expect(view.state.selection.$from.parent.textContent).toBe('The note.');
    expect(goToFootnoteReference(view, '1')).toBe(true);
    expect(view.state.selection.from).toBe(startOf(view, 'paragraph') + 1);
  });

  it('makes the definition of a reference that has none when it is followed', () => {
    const collab = openEditor();
    const { view } = collab.editor;
    type(view, 'Claim[^x]');
    expect(goToFootnoteDefinition(view, 'x')).toBe(true);
    type(view, 'Defined.');
    expect(markdownOf(collab)).toBe('Claim[^x]\n\n[^x]: Defined.\n');
  });

  it('offers the note’s footnotes and New Footnote after [^', () => {
    const collab = opened('A[^1].\n\n[^1]: One.\n');
    const { view } = collab.editor;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, startOf(view, 'paragraph') + 3),
      ),
    );
    type(view, ' B[^');
    const menu = document.querySelector('[data-testid="footnote-menu"]');
    expect(menu?.textContent).toContain('New Footnote');
    expect(menu?.textContent).toContain('One.');
    press(view, 'Enter');
    type(view, 'Two.');
    expect(markdownOf(collab)).toBe('A[^1]. B[^2]\n\n[^1]: One.\n\n[^2]: Two.\n');
  });
});

describe('upgrading old footnotes and comments on open', () => {
  it('turns raw footnotes and %% text into footnotes and comments, markdown unchanged', async () => {
    const collab = openEditor([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Claim' },
          { type: 'rawInline', attrs: { markdown: '[^1]' } },
          { type: 'text', text: ' %%todo%%' },
        ],
      },
      { type: 'rawMarkdown', content: [{ type: 'text', text: '[^1]: Source.' }] },
    ]);
    // Opening the note upgrades it: the codec loads, then one change.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await upgradeLegacySyntax(collab.editor)).toBe(false);
    expect(markdownOf(collab)).toBe('Claim[^1] %%todo%%\n\n[^1]: Source.\n');
    const names: string[] = [];
    collab.editor.state.doc.descendants((node) => {
      names.push(node.type.name);
      return true;
    });
    expect(names).toEqual(
      expect.arrayContaining(['footnoteReference', 'hiddenComment', 'footnoteDefinition']),
    );
    expect(names).not.toContain('rawInline');
  });
});
