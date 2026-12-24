/**
 * Undo and Redo in the app's text fields (A2049): a title, a palette, a dialog's field.
 *
 * A browser keeps one history for the whole page, so its own Undo in a title went on into the
 * note's text and took that away, unseen by the note's history. It also closes a step at any
 * change elsewhere on the page (a list that follows the typing), so it went a letter at a time.
 * Here each field remembers its own edits, and one Undo takes back what was typed without a
 * pause, as it does in a note. In the Mac app ⌘Z reaches the page as the Edit menu's Undo too.
 */
import { comboFromEvent, isApplePlatform } from '@penmoss/editor/keys';
import { isTextField } from './text-field';

type Undo = 'undo' | 'redo';
type Field = HTMLInputElement | HTMLTextAreaElement;

const UNDO: Readonly<Record<string, Undo>> = {
  'Mod+Z': 'undo',
  'Mod+Shift+Z': 'redo',
  'Mod+Y': 'redo',
};

/** Typing within this of the last edit is one step, as in a note's own history. */
const PAUSE_MS = 500;
/** The edits remembered for a field. */
const MAX_EDITS = 1000;

interface Edit {
  /** The field's text after it, and when it was made. */
  readonly text: string;
  readonly at: number;
  /** One step with the edit before it. */
  readonly joined: boolean;
}

interface Edits {
  /** The edits made; the first is the text before them. */
  readonly made: Edit[];
  /** Which of them the field shows now. */
  now: number;
  /** The field lost the focus since the last one: the next starts a step. */
  left: boolean;
}

const fields = new WeakMap<Element, Edits>();
/** What was typed in last: the browser's own history starts with it. */
let latest: EventTarget | null = null;
/** An undo is under way, so what the field reports is not typing. */
let undoing = false;

const isField = (element: Element): element is Field =>
  element.matches('input, textarea') && 'value' in element;

const textOf = (field: Element): string =>
  isField(field) ? field.value : (field.textContent ?? '');

/** The text before the edit under way, kept by `beforeinput`. */
function editsOf(field: Element): Edits {
  const text = textOf(field);
  let edits = fields.get(field);
  if (!edits || edits.made[edits.now]?.text !== text) {
    // New to us, or its text was set by the page.
    edits = { made: [{ text, at: 0, joined: false }], now: 0, left: false };
    fields.set(field, edits);
  }
  return edits;
}

function edited(field: Element, at: number): void {
  const edits = fields.get(field);
  if (!edits) return;
  const text = textOf(field);
  const last = edits.made[edits.now]!;
  if (last.text === text) return;
  edits.made.length = edits.now + 1;
  const joined = edits.now > 0 && !edits.left && at - last.at < PAUSE_MS;
  edits.made.push({ text, at, joined });
  edits.left = false;
  if (edits.made.length > MAX_EDITS) {
    edits.made.splice(0, edits.made.length - MAX_EDITS);
    edits.made[0] = { ...edits.made[0]!, joined: false };
  }
  edits.now = edits.made.length - 1;
}

/** Where one step from here ends: the start of the typing before it, or the end of that after. */
function stepFrom(edits: Edits, what: Undo): number {
  let end = edits.now;
  if (what === 'undo') {
    while (edits.made[end]!.joined) end -= 1;
    return Math.max(0, end - 1);
  }
  end = Math.min(end + 1, edits.made.length - 1);
  while (edits.made[end + 1]?.joined) end += 1;
  return end;
}

const HIGH_SURROGATE = /[\uD800-\uDBFF]$/;
const LOW_SURROGATE = /^[\uDC00-\uDFFF]/;

/** Makes `field` say `text` as typing would, with the caret after what changed. */
function retype(field: Field, text: string): void {
  const now = field.value;
  let start = 0;
  while (start < now.length && start < text.length && now[start] === text[start]) start += 1;
  let same = 0;
  const most = Math.min(now.length, text.length) - start;
  while (same < most && now.at(-1 - same) === text.at(-1 - same)) same += 1;
  // Never half an emoji.
  if (HIGH_SURROGATE.test(now.slice(0, start))) start -= 1;
  if (same > 0 && LOW_SURROGATE.test(now.slice(now.length - same))) same -= 1;
  let put = text.slice(start, text.length - same);
  try {
    field.setSelectionRange(start, now.length - same);
  } catch {
    // An email's or a number's field has no positions in it.
    field.select();
    put = text;
  }
  const doc = field.ownerDocument;
  // It fires `input`, so whatever follows the typing follows this.
  if (put ? doc.execCommand('insertText', false, put) : doc.execCommand('delete')) return;
  if (field.value === text) return;
  field.value = '';
  field.setRangeText(text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Takes the browser's own steps in an editable element (the markdown source) to edit `end`. Only
 * while it was typed in last: before that, the browser's history is some other text's.
 */
function browserSteps(element: Element, what: Undo, edits: Edits, end: number): void {
  if (latest !== element) return;
  while (edits.now !== end) {
    const before = textOf(element);
    element.ownerDocument.execCommand(what);
    const text = textOf(element);
    if (text === before) return;
    // One of its steps can take back several edits: where that leaves the text.
    const reached =
      what === 'undo'
        ? edits.made.findLastIndex((edit, i) => i < edits.now && edit.text === text)
        : edits.made.findIndex((edit, i) => i > edits.now && edit.text === text);
    if (reached < 0) {
      fields.delete(element);
      return;
    }
    edits.now = reached;
    if (what === 'undo' ? reached < end : reached > end) return;
  }
}

/** Undoes (or redoes) the typing in the text field with focus; false when no field has it. */
function undoInField(what: Undo, doc: Document = document): boolean {
  const field = doc.activeElement;
  if (!field || !isTextField(field)) return false;
  const edits = editsOf(field);
  const end = stepFrom(edits, what);
  if (end === edits.now) return true;
  undoing = true;
  try {
    if (isField(field)) {
      edits.now = end;
      retype(field, edits.made[end]!.text);
      latest = field;
    } else browserSteps(field, what, edits, end);
  } finally {
    undoing = false;
  }
  return true;
}

/**
 * ⌘Z, ⇧⌘Z and ⌘Y in a text field, ahead of the app's shortcuts, and a browser's own Edit → Undo.
 * Returns the stop.
 */
export function startFieldUndo(win: Window): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const what = UNDO[comboFromEvent(event) ?? ''];
    if (!what || !isTextField(event.target) || !undoInField(what, win.document)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const onBeforeInput = (event: InputEvent) => {
    if (undoing) return;
    const what = historyInput(event);
    if (!isTextField(event.target)) return;
    if (!what) editsOf(event.target as Element);
    else if (undoInField(what, win.document)) event.preventDefault();
  };
  const onInput = (event: Event) => {
    if (undoing) return;
    latest = event.target;
    if (isTextField(event.target)) edited(event.target as Element, event.timeStamp);
  };
  const onFocusOut = (event: FocusEvent) => {
    const edits = event.target instanceof Element ? fields.get(event.target) : undefined;
    if (edits) edits.left = true;
  };
  win.addEventListener('keydown', onKeyDown, true);
  win.addEventListener('beforeinput', onBeforeInput, true);
  win.addEventListener('input', onInput, true);
  win.addEventListener('focusout', onFocusOut, true);
  return () => {
    win.removeEventListener('keydown', onKeyDown, true);
    win.removeEventListener('beforeinput', onBeforeInput, true);
    win.removeEventListener('input', onInput, true);
    win.removeEventListener('focusout', onFocusOut, true);
  };
}

/** What a browser's own Undo or Redo (its Edit menu, a shake) is about to do; null for typing. */
export function historyInput(event: InputEvent): Undo | null {
  if (event.inputType === 'historyUndo') return 'undo';
  return event.inputType === 'historyRedo' ? 'redo' : null;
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
