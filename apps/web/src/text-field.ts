/** The kinds of `<input>` a person types in, each with an undo of its own. */
const TYPED_INPUT =
  'input:not([type]), input[type="text"], input[type="search"], input[type="url"], ' +
  'input[type="email"], input[type="number"], input[type="password"], input[type="tel"]';
const EDITABLE = '[contenteditable]:not([contenteditable="false"])';
/** A note's body: its undo is the note's own (the collaborative one), not the page's. */
const NOTE_BODY = '.ProseMirror';

const elementOf = (target: EventTarget | null): HTMLElement | null =>
  typeof HTMLElement !== 'undefined' && target instanceof HTMLElement ? target : null;

/**
 * Whether `target` is a text field: a note's title, a dialog's or a palette's field, one a block
 * shows inside the note. Undo and Redo in it are the field's own, never the note's.
 */
export function isTextField(target: EventTarget | null): boolean {
  const element = elementOf(target);
  if (!element) return false;
  if (element.matches(`textarea, ${TYPED_INPUT}`)) return true;
  const editable = element.closest(EDITABLE);
  return editable !== null && !editable.matches(NOTE_BODY);
}

/** Whether `target` takes typing: a text field or a note's body. */
export function isWriting(target: EventTarget | null): target is HTMLElement {
  return isTextField(target) || elementOf(target)?.closest(EDITABLE) != null;
}

/** What Safari and Chromium say a key is while an input method has it. */
const TAKEN_BY_INPUT_METHOD = 229;

/**
 * Keys an input method has are never the app's in a text field: Return chooses a Japanese word,
 * and Escape puts it back, while a folder is renamed or a filter typed (A2049). They reach the
 * field and nothing else, so no handler has to ask. Returns the stop.
 */
export function keepComposingKeys(win: Window): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    // Safari ends the word before its Return arrives; a phone's keyboard names no key at all.
    const taken =
      event.isComposing ||
      (event.keyCode === TAKEN_BY_INPUT_METHOD && event.key !== 'Unidentified');
    if (taken && isTextField(event.target)) event.stopPropagation();
  };
  win.addEventListener('keydown', onKeyDown, true);
  return () => win.removeEventListener('keydown', onKeyDown, true);
}
