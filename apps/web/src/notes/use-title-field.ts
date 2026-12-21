/**
 * Single-line wrapped title textarea behaviour for a note (T39, T64 item 6, PEN-135): initial
 * title focus, paste/drop flattening, ResizeObserver height sync, Enter/↓ to enter body, and
 * Backspace/↑ handoff from the editor's first line back into the title.
 */
import {
  ARROW_UP_INTO_TITLE,
  BACKSPACE_INTO_TITLE,
  type BackspaceIntoTitleDetail,
} from '@penmoss/editor';
import { pastedTitle } from '@penmoss/editor/title';
import {
  useEffect,
  useLayoutEffect,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import type { Notes } from './service';
import { caretOnLastLine, fitHeight, isLineBreak } from './title-field';

export function useTitleField({
  id,
  notes,
  preview,
  titleRef,
  slotRef,
  enterBody,
}: {
  readonly id: string;
  readonly notes: Notes;
  readonly preview: boolean;
  readonly titleRef: RefObject<HTMLTextAreaElement | null>;
  readonly slotRef: RefObject<HTMLDivElement | null>;
  readonly enterBody: () => void;
}) {
  // A note created here takes focus in its title at once, before it has loaded,
  // so typing never lands on the New note button (and creates another note).
  useLayoutEffect(() => {
    if (!preview && notes.takeTitleFocus(id)) titleRef.current?.focus();
  }, [id, notes, titleRef, preview]);

  // The title is one line: pasted line breaks become spaces, and nothing but text goes in.
  const onTitlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const text = event.clipboardData.getData('text/plain');
    event.preventDefault();
    const field = event.currentTarget;
    // As typing: one step of the field's own undo, and its input event.
    if (document.execCommand('insertText', false, pastedTitle(text))) return;
    field.setRangeText(
      pastedTitle(text),
      field.selectionStart ?? field.value.length,
      field.selectionEnd ?? field.value.length,
      'end',
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };

  // Dropped text goes in as pasted text does: on one line.
  const onTitleDrop = (event: DragEvent<HTMLTextAreaElement>) => {
    const text = event.dataTransfer.getData('text/plain');
    if (!text) return;
    event.preventDefault();
    const field = event.currentTarget;
    field.focus();
    if (document.execCommand('insertText', false, pastedTitle(text))) return;
    field.setRangeText(pastedTitle(text), field.selectionStart, field.selectionEnd, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };

  // The title is shown wrapped, as a textarea, but stays one line (T39): a line break from
  // an on-screen keyboard that sends no Enter key moves to the body as Enter does; the
  // field's height follows its width.
  useEffect(() => {
    const field = titleRef.current;
    if (!field) return;
    const onBeforeInput = (event: InputEvent) => {
      if (!isLineBreak(event.inputType)) return;
      event.preventDefault();
      enterBody();
    };
    field.addEventListener('beforeinput', onBeforeInput);
    const resized =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => fitHeight(field));
    resized?.observe(field);
    return () => {
      field.removeEventListener('beforeinput', onBeforeInput);
      resized?.disconnect();
    };
  }, [enterBody, titleRef]);

  // Backspace at the start of the note's first line (T64 item 6): the line joins the title and
  // the caret goes to the join. The editor asks through its element, which sits in the slot.
  useEffect(() => {
    const slot = slotRef.current;
    if (!slot) return;
    const onBackspace = (event: Event) => {
      const field = titleRef.current;
      if (!field || field.readOnly) return;
      event.preventDefault();
      const { text } = (event as CustomEvent<BackspaceIntoTitleDetail>).detail;
      const at = field.value.length;
      if (text) {
        field.setRangeText(pastedTitle(text), at, at, 'start');
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }
      field.focus();
      field.setSelectionRange(at, at);
    };
    // ↑ on the note's first line goes to the end of the title (PEN-135), as ↓ comes back.
    const onArrowUp = (event: Event) => {
      const field = titleRef.current;
      if (!field) return;
      event.preventDefault();
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    };
    slot.addEventListener(BACKSPACE_INTO_TITLE, onBackspace);
    slot.addEventListener(ARROW_UP_INTO_TITLE, onArrowUp);
    return () => {
      slot.removeEventListener(BACKSPACE_INTO_TITLE, onBackspace);
      slot.removeEventListener(ARROW_UP_INTO_TITLE, onArrowUp);
    };
  }, [slotRef, titleRef]);

  const onTitleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      enterBody();
      return;
    }
    // ↓ on the title's last line goes to the start of the note's first line, as Enter does
    // (PEN-135, A1360); with Shift, ⌥, ⌘ or Ctrl it keeps its meaning in the title.
    if (event.key !== 'ArrowDown' || event.shiftKey || event.altKey || event.metaKey) return;
    if (event.ctrlKey || !caretOnLastLine(event.currentTarget)) return;
    event.preventDefault();
    enterBody();
  };

  return { onTitlePaste, onTitleDrop, onTitleKeyDown };
}
