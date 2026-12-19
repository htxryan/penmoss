/**
 * Keys pressed just after the note takes focus keep their selection (issue #224, A1141).
 *
 * When the note gains focus, ProseMirror waits 20 ms and then, if the page's selection differs
 * from the last one its observer read, writes the editor's own selection back over it. That
 * puts the caret back where it was when focus arrived through code. But a key that moves the
 * selection inside those 20 ms (more under load, when the timer runs late) has changed the
 * page's selection before the browser reports it in `selectionchange`, so the write undoes it:
 * a quick Shift+→ after a click selected one character fewer.
 *
 * This plugin's focus handler runs just before ProseMirror's and does its work: it marks the
 * view focused (so ProseMirror's handler only notes the time and sets no timer of its own) and
 * sets the same 20 ms timer. When it fires, a selection the person has moved with a key since
 * the focus is read into the editor, as ProseMirror's observer would a moment later; with no
 * key, the editor's selection is restored to the page as before.
 *
 * ProseMirror also reads a caret at the very start of the note, within 200 ms of a focus, as the
 * browser's own reset on focus, and writes its last selection back over it. A key that moves the
 * caret is the person's doing, so it ends that window too (PEN-144): ↓ from the title, then ↓ and
 * ↑ in quick succession, put the caret back on the second line, and the next ↑ never reached the
 * title.
 *
 * Focus that arrives through code or the keyboard (a dialog or the palette handing focus back, Tab)
 * gets the editor's selection on the page at once, not after those 20 ms: the browser puts the
 * page's caret at the note's start when it focuses it, and a character typed before the timer
 * ran (a Sync Now from the palette, then typing on, with the pull keeping the page busy) went in
 * there, at the top of the note (PEN-402, S3). A click still places its own caret: its focus
 * follows a pointerdown on the note, and waits for the timer as before. Only the first focus after
 * that pointerdown counts as the click's, and none after a key (on CI the palette closed within a
 * second of the click that started the line, and its focus was taken for the click's).
 */
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { readDOMSelection } from './line-symbols';

const focusSelectionKey = new PluginKey('penmossFocusSelection');

/** ProseMirror's delay before it restores the selection on focus (prosemirror-view `focus`). */
const FOCUS_RESTORE_DELAY_MS = 20;

/** How long after a pointerdown on the note a focus counts as that pointer's (a click's). */
const POINTER_FOCUS_MS = 1000;

interface Range {
  readonly anchorNode: Node | null;
  readonly anchorOffset: number;
  readonly focusNode: Node | null;
  readonly focusOffset: number;
}

/** The page's selection as ProseMirror reads it (its internal `domSelectionRange`). */
function rangeOf(view: EditorView): Range {
  const internals = view as unknown as { domSelectionRange?: () => Range };
  const range = internals.domSelectionRange?.() ?? view.dom.ownerDocument.getSelection();
  return {
    anchorNode: range?.anchorNode ?? null,
    anchorOffset: range?.anchorOffset ?? 0,
    focusNode: range?.focusNode ?? null,
    focusOffset: range?.focusOffset ?? 0,
  };
}

/** The keys that move the caret without changing the note. */
const CARET_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

/** The parts of ProseMirror's view its own focus handler uses (prosemirror-view `focus`). */
interface ViewInternals {
  focused?: boolean;
  /** When the view last took focus; its observer's reset-on-focus check reads it. */
  input?: { lastFocus?: number };
  domObserver?: {
    stop(): void;
    start(): void;
    currentSelection: { eq(range: Range): boolean };
  };
}

function focusSelectionPlugin(): Plugin {
  /** Set from the focus until the timer runs: whether a key came meanwhile. */
  let pending: { keyed: boolean } | null = null;
  /**
   * When a pointer last went down on the note: a focus soon after is a click's. The click's own
   * focus ends it, and so does a key, so a later focus (the palette's, a second after the click
   * that started the line) is taken as one through code.
   */
  let pointerAt = -Infinity;
  return new Plugin({
    key: focusSelectionKey,
    props: {
      handleDOMEvents: {
        focus: (view) => {
          const internals = view as unknown as ViewInternals;
          const observer = internals.domObserver;
          // Only when ProseMirror would set its timer, and only while its shape is the known one.
          if (internals.focused || !observer || typeof internals.focused !== 'boolean') {
            return false;
          }
          observer.stop();
          view.dom.classList.add('ProseMirror-focused');
          observer.start();
          internals.focused = true;
          // Through code or the keyboard: the editor's selection on the page before any key.
          const clicked = performance.now() - pointerAt <= POINTER_FOCUS_MS;
          pointerAt = -Infinity;
          if (!clicked) view.focus();
          const watch = { keyed: false };
          pending = watch;
          setTimeout(() => {
            if (pending === watch) pending = null;
            // Closed or off the page meanwhile: its document may be gone (as the toolbar's).
            if (view.isDestroyed || !view.dom.isConnected || !view.hasFocus()) return;
            if (observer.currentSelection.eq(rangeOf(view))) return;
            if (watch.keyed) readDOMSelection(view);
            // The editor's selection back on the page; view.focus() writes it, focus is kept.
            else view.focus();
          }, FOCUS_RESTORE_DELAY_MS);
          // ProseMirror's handler still runs: it notes the time, and sees the view focused.
          return false;
        },
        pointerdown: () => {
          pointerAt = performance.now();
          return false;
        },
        keydown: (view, event) => {
          // A key after the click: a focus from here on is not that click's.
          pointerAt = -Infinity;
          if (pending) pending.keyed = true;
          const input = (view as unknown as ViewInternals).input;
          // As ProseMirror does once its check has run: no reset on focus is waiting any more.
          if (CARET_KEYS.has(event.key) && typeof input?.lastFocus === 'number')
            input.lastFocus = 0;
          return false;
        },
      },
    },
  });
}

export const FocusSelection = Extension.create({
  name: 'focusSelection',
  addProseMirrorPlugins() {
    return [focusSelectionPlugin()];
  },
});
