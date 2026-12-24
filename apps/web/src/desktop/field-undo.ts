/**
 * Undo and Redo in the Mac app's text fields (A2049). macOS sends ⌘Z to the Edit menu, whose
 * Undo is the note's, so without this it did nothing in a title, a palette or Quick Capture.
 */
import { comboFromEvent, isApplePlatform } from '@penmoss/editor/keys';
import { isTextField } from '../text-field';

const UNDO: Readonly<Record<string, 'undo' | 'redo'>> = {
  'Mod+Z': 'undo',
  'Mod+Shift+Z': 'redo',
  'Mod+Y': 'redo',
};

/** Undoes (or redoes) the typing in the text field with focus; false when no field has it. */
export function undoInField(what: 'undo' | 'redo', doc: Document = document): boolean {
  if (!isTextField(doc.activeElement)) return false;
  // The only way a page reaches a field's own undo history. It fires `input`, as typing does.
  doc.execCommand(what);
  return true;
}

/** ⌘Z, ⇧⌘Z and ⌘Y in a text field, ahead of the app's shortcuts. Returns the stop. */
export function startFieldUndo(win: Window): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const what = UNDO[comboFromEvent(event) ?? ''];
    if (!what || !isTextField(event.target) || !undoInField(what, win.document)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  win.addEventListener('keydown', onKeyDown, true);
  return () => win.removeEventListener('keydown', onKeyDown, true);
}

/**
 * Edit → Undo and Redo chosen with the pointer: the field's with focus in one; else the keys, for
 * a page that keeps a history of its own (a base's cells). False when neither took it.
 */
export function undoFromMenu(what: 'undo' | 'redo', doc: Document = document): boolean {
  if (undoInField(what, doc)) return true;
  const target = doc.activeElement ?? doc.body;
  if (target.closest('.ProseMirror')) return false;
  const apple = isApplePlatform();
  const keys = new KeyboardEvent('keydown', {
    key: 'z',
    code: 'KeyZ',
    metaKey: apple,
    ctrlKey: !apple,
    shiftKey: what === 'redo',
    bubbles: true,
    cancelable: true,
  });
  return !target.dispatchEvent(keys);
}
