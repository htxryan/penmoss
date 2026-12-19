import type { EditorView } from '@tiptap/pm/view';
import { describe, expect, it } from 'vitest';
import { openEditor, paragraph, select, startOf } from './support/editor';

// PEN-144: a key that moves the caret to the note's start just after the note took focus keeps
// it there. ProseMirror reads a caret at the very start of the document, within 200 ms of a focus,
// as the browser's own reset on focus, and writes its last selection back over it; so ↓ from the
// title, ↓ and ↑ in quick succession (under load, the time a test takes) left the caret on the
// second line, and the next ↑ never reached the title.

/** ProseMirror's observer: what the page's `selectionchange` runs. */
const observer = (view: EditorView) =>
  (view as unknown as { domObserver: { flush(): void } }).domObserver;

/** The page's caret at a character of a block's text, as the browser puts it after a key. */
function domCaret(view: EditorView, block: number, offset: number): void {
  const text = view.dom.children[block]!.firstChild!;
  view.dom.ownerDocument.getSelection()!.collapse(text, offset);
}

function focused() {
  const collab = openEditor([paragraph('first line'), paragraph('second line')]);
  const { view } = collab.editor;
  view.focus();
  const second = startOf(view, 'paragraph', 1) + 3;
  select(view, second);
  return { view, second };
}

describe('the caret just after the note takes focus (PEN-144)', () => {
  it('stays at the note’s start when a key put it there', () => {
    const { view } = focused();
    view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    // The browser's ↑ moves the page's caret to the start, then reports it.
    domCaret(view, 0, 0);
    observer(view).flush();
    expect(view.state.selection.head).toBe(1);
  });

  it('is put back where the editor had it when no key moved it (the browser’s reset)', () => {
    const { view, second } = focused();
    domCaret(view, 0, 0);
    observer(view).flush();
    expect(view.state.selection.head).toBe(second);
  });

  it('is put back after a key that moves no caret, such as Shift', () => {
    const { view, second } = focused();
    view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
    domCaret(view, 0, 0);
    observer(view).flush();
    expect(view.state.selection.head).toBe(second);
  });
});

// PEN-402 (S3): focus handed back through code (the palette's Sync Now closing) put the page's
// caret at the note's start, and a character typed before ProseMirror's 20 ms restore went in
// there, at the top of the note.
describe('focus that arrives through code or the keyboard', () => {
  /** The note with its caret in the second line, then focus elsewhere (a dialog's field). */
  function blurred() {
    const { view, second } = focused();
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    return { view, second, field };
  }

  /** Where the page's caret is, as a position in the note. */
  const pageCaret = (view: EditorView) => {
    const selection = view.dom.ownerDocument.getSelection()!;
    return view.posAtDOM(selection.anchorNode!, selection.anchorOffset);
  };

  it('puts the editor’s selection on the page at once, before any key', () => {
    const { view, second, field } = blurred();
    // The browser's caret at the note's start, as focusing it from code leaves it.
    domCaret(view, 0, 0);
    view.dom.focus();
    expect(pageCaret(view)).toBe(second);
    expect(view.state.selection.head).toBe(second);
    field.remove();
  });

  it('leaves a click’s own caret to the click', () => {
    const { view, field } = blurred();
    view.dom.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    domCaret(view, 0, 2);
    view.dom.focus();
    expect(pageCaret(view)).toBe(3);
    field.remove();
  });

  // On CI the palette closed within a second of the click that started the draft, and its focus
  // was taken for that click's: the chunk typed next went in at the top of the note.
  it('takes a focus soon after a click’s own for one through code', () => {
    const { view, second, field } = blurred();
    view.dom.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    view.dom.focus();
    select(view, second);
    field.focus();
    domCaret(view, 0, 0);
    view.dom.focus();
    expect(pageCaret(view)).toBe(second);
    field.remove();
  });

  it('takes a focus after a click and a key for one through code', () => {
    const { view, second, field } = blurred();
    view.dom.focus();
    select(view, second);
    // A click on the note it already has focus: no focus follows it. Then a key (⌘K).
    view.dom.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
    field.focus();
    domCaret(view, 0, 0);
    view.dom.focus();
    expect(pageCaret(view)).toBe(second);
    field.remove();
  });
});
