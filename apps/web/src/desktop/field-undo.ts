/**
 * Undo and Redo in the Mac app's text fields (A2049). macOS sends ⌘Z to the Edit menu, whose
 * Undo is the note's, so without this it did nothing in a title, a palette or Quick Capture.
 *
 * The field's own history does the undoing. Chromium closes a step at any change elsewhere on the
 * page (a list that follows the typing), so it would take back a letter at a time: here one Undo
 * takes back what was typed without a pause, as it does in a note.
 */
import { comboFromEvent, isApplePlatform } from '@penmoss/editor/keys';
import { isTextField } from '../text-field';

type Undo = 'undo' | 'redo';

const UNDO: Readonly<Record<string, Undo>> = {
  'Mod+Z': 'undo',
  'Mod+Shift+Z': 'redo',
  'Mod+Y': 'redo',
};

/** Typing within this of the last edit is one step, as in a note's own history. */
const PAUSE_MS = 500;
/** The edits remembered for a field; before them, Undo goes one of Chromium's steps at a time. */
const MAX_EDITS = 1000;

interface Edits {
  /** The field's text after each edit, and when it was made; the first is the text before them. */
  readonly made: Array<{ readonly text: string; readonly at: number }>;
  /** Which of them the field shows now. */
  now: number;
}

const fields = new WeakMap<Element, Edits>();

const textOf = (field: Element): string =>
  'value' in field ? String(field.value) : (field.textContent ?? '');

/** The text before the edit under way, kept by `beforeinput`. */
function editsOf(field: Element): Edits {
  const text = textOf(field);
  let edits = fields.get(field);
  if (!edits || edits.made[edits.now]?.text !== text) {
    // New to us, or its text was set by the page, which empties the field's own history too.
    edits = { made: [{ text, at: 0 }], now: 0 };
    fields.set(field, edits);
  }
  return edits;
}

function edited(field: Element, at: number): void {
  const edits = fields.get(field);
  if (!edits) return;
  const text = textOf(field);
  if (edits.made[edits.now]?.text === text) return;
  edits.made.length = edits.now + 1;
  edits.made.push({ text, at });
  if (edits.made.length > MAX_EDITS) edits.made.splice(0, edits.made.length - MAX_EDITS);
  edits.now = edits.made.length - 1;
}

/** Whether edits `i` and the one before it are one step. */
const together = ({ made }: Edits, i: number): boolean =>
  i > 1 && made[i]!.at - made[i - 1]!.at < PAUSE_MS;

/** Undoes (or redoes) the typing in the text field with focus; false when no field has it. */
export function undoInField(what: Undo, doc: Document = document): boolean {
  const field = doc.activeElement;
  if (!field || !isTextField(field)) return false;
  const edits = editsOf(field);
  // Where this step ends: the start of the typing before it, or the end of the typing after.
  let end = edits.now;
  if (what === 'undo') {
    while (together(edits, end)) end -= 1;
    end -= 1;
  } else {
    end += 1;
    while (end + 1 < edits.made.length && together(edits, end + 1)) end += 1;
  }
  const goal = edits.made[end];
  do {
    const before = textOf(field);
    // The only way a page reaches a field's own undo history. It fires `input`, as typing does.
    doc.execCommand(what);
    const text = textOf(field);
    if (text === before) break;
    // One of Chromium's steps can take back several edits: where that leaves the field.
    const reached =
      what === 'undo'
        ? edits.made.findLastIndex((edit, i) => i < edits.now && edit.text === text)
        : edits.made.findIndex((edit, i) => i > edits.now && edit.text === text);
    if (reached < 0) {
      fields.delete(field);
      break;
    }
    edits.now = reached;
  } while (goal && (what === 'undo' ? edits.now > end : edits.now < end));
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
  const isHistory = (event: Event) =>
    /^history/.test((event as InputEvent).inputType ?? '') || !isTextField(event.target);
  const onBeforeInput = (event: Event) => {
    if (!isHistory(event)) editsOf(event.target as Element);
  };
  const onInput = (event: Event) => {
    if (!isHistory(event)) edited(event.target as Element, event.timeStamp);
  };
  win.addEventListener('keydown', onKeyDown, true);
  win.addEventListener('beforeinput', onBeforeInput, true);
  win.addEventListener('input', onInput, true);
  return () => {
    win.removeEventListener('keydown', onKeyDown, true);
    win.removeEventListener('beforeinput', onBeforeInput, true);
    win.removeEventListener('input', onInput, true);
  };
}

/**
 * Edit → Undo and Redo chosen with the pointer: the field's with focus in one; else the keys, for
 * a page that keeps a history of its own (a base's cells). False when neither took it.
 */
export function undoFromMenu(what: Undo, doc: Document = document): boolean {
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
