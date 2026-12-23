/**
 * Due dates in a note (PEN-434): the date in a task's line (`📅 2026-12-24`, core's `task-due`)
 * shows as a chip, marked when it is late or today, and a press on it opens the due date menu.
 * Set Due Date… opens it for the tasks in the selection. The chip is a decoration: the date stays
 * text in the note, and setting one changes only its own characters.
 */
import { todayIn, type PlainDate } from '@penmoss/core/periodic';
import { dueIn, placedDueEdits, type InlinePiece } from '@penmoss/core/task-due';
import { findCheckboxSymbol } from '@penmoss/core/tasks';
import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { DuePicker } from '../due-picker';
import { asOwnUndoStep } from './block-move';
import { changedNodes } from './changes';

export interface DueDateOptions {
  /** Today in the notebook's time zone; this device's without. */
  readonly today: (() => PlainDate) | undefined;
}

interface DueDateStorage {
  picker: DuePicker | null;
  readonly today: () => PlainDate;
}

export const deviceToday = () => todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone);

const storageOf = (editor: Editor): DueDateStorage | undefined =>
  (editor.storage as unknown as { dueDate?: DueDateStorage }).dueDate;

/** A task's line: its textblock, where it is, and whether the task is done. */
interface TaskLine {
  readonly block: PMNode;
  readonly pos: number;
  readonly checked: boolean;
}

/** The blocks a task's line can be, as core's `extractTasks` reads them. */
const isLine = (node: PMNode) => node.type.name === 'paragraph' || node.type.name === 'heading';

/** The task whose line is `block`, by its item's box or its own ☐ or ☑; null for other text. */
function taskLine(
  block: PMNode,
  pos: number,
  parent: PMNode | null,
  first: boolean,
): TaskLine | null {
  if (!isLine(block)) return null;
  if (parent?.type.name === 'taskItem' && first) {
    return { block, pos, checked: parent.attrs['checked'] === true };
  }
  const box = findCheckboxSymbol(block.textContent);
  return box ? { block, pos, checked: box.checked } : null;
}

/** The tasks with a line in `[from, to]`, in order. */
function taskLinesIn(doc: PMNode, from: number, to: number): TaskLine[] {
  const lines: TaskLine[] = [];
  doc.nodesBetween(from, to, (node, pos, parent, index) => {
    const line = taskLine(node, pos, parent, index === 0);
    if (line) lines.push(line);
    return !node.isTextblock;
  });
  return lines;
}

/** A line's runs and inline nodes, as core places a date among them. */
function piecesOf(block: PMNode): InlinePiece[] {
  const pieces: InlinePiece[] = [];
  block.forEach((child) => {
    if (child.isText) {
      const code = child.marks.some((mark) => mark.type.name === 'code');
      pieces.push({ text: child.text!, size: child.nodeSize, code });
      return;
    }
    const { alias, title, target } = child.attrs as Record<string, string | null>;
    const words =
      child.type.name === 'hardBreak'
        ? '\n'
        : child.type.name === 'wikilink'
          ? alias || title || target || ''
          : '';
    pieces.push({ text: words, size: child.nodeSize });
  });
  return pieces;
}

/** A line's text in document places (code and inline nodes blank), so a date's place is its own. */
function placedText(block: PMNode): string {
  return piecesOf(block)
    .map(({ text, size, code }) => (code || text.length !== size ? ' '.repeat(size) : text))
    .join('');
}

/** A line's date and where its chip is, from the line's start; a date that is a link has no chip. */
const chipOf = (block: PMNode) => dueIn(placedText(block));

const dueOf = (block: PMNode): string | null =>
  dueIn(
    piecesOf(block)
      .map(({ text, code }) => (code ? '' : text))
      .join(''),
  )?.date ?? null;

interface DueState {
  readonly chips: DecorationSet;
  /** The day the chips were marked for. */
  readonly today: string;
}

const dueDateKey = new PluginKey<DueState>('penmossDueDate');

function chipFor({ block, pos, checked }: TaskLine, today: string): Decoration | null {
  const due = chipOf(block);
  if (!due) return null;
  const when = checked || due.date > today ? null : due.date === today ? 'today' : 'late';
  return Decoration.inline(pos + 1 + due.from, pos + 1 + due.to, {
    class: 'pm-due',
    'data-event': 'editor.due.open',
    ...(when ? { 'data-due': when } : {}),
  });
}

const chipsIn = (doc: PMNode, from: number, to: number, today: string): Decoration[] =>
  taskLinesIn(doc, from, to).flatMap((line) => chipFor(line, today) ?? []);

/** Gives every line this date, or none (null), in one transaction: one undo step. */
function setDue(view: EditorView, lines: readonly TaskLine[], due: string | null): void {
  const { tr, schema } = view.state;
  // From the last line up, so each leaves the places of those before it.
  for (const { block, pos } of [...lines].reverse()) {
    for (const { from, to, insert } of placedDueEdits(piecesOf(block), due)) {
      const [start, end] = [pos + 1 + from, pos + 1 + to];
      if (!insert) tr.delete(start, end);
      // A changed date keeps the marks it had; a new one has none.
      else {
        const marks = from < to ? (block.nodeAt(from)?.marks ?? []) : [];
        tr.replaceWith(start, end, schema.text(insert, marks));
      }
    }
  }
  if (tr.docChanged) asOwnUndoStep(view, () => view.dispatch(tr));
}

/** The selection's tasks: the caret's own, or every one the selection touches. */
const selectedTasks = ({ doc, selection }: EditorState): TaskLine[] =>
  taskLinesIn(doc, selection.from, selection.to);

/** Whether the selection has a task to date. */
export const canSetDue = (editor: Editor): boolean =>
  editor.isEditable && storageOf(editor) !== undefined && selectedTasks(editor.state).length > 0;

/**
 * Opens the due date menu for the tasks in the selection, or for the one line at `at`. False when
 * there is no task there.
 */
export function openDuePicker(editor: Editor, at?: number): boolean {
  const storage = storageOf(editor);
  const { view } = editor;
  if (!storage || !editor.isEditable) return false;
  const find = (state: EditorState) =>
    at === undefined ? selectedTasks(state) : taskLinesIn(state.doc, at, at);
  const lines = find(view.state);
  if (lines.length === 0) return false;
  const writing = view.hasFocus();
  const dates = new Set(lines.map(({ block }) => dueOf(block)));
  /** The chip, or the caret: where the menu opens. Asked for late too, once the note has closed. */
  const anchorRect = () => {
    if (editor.isDestroyed) return new DOMRect();
    try {
      const chip = view.domAtPos(places[0]! + 1).node;
      const shown = (chip instanceof Element ? chip : chip.parentElement)
        ?.closest('p, h1, h2, h3, h4, h5, h6')
        ?.querySelector('.pm-due');
      if (shown) return shown.getBoundingClientRect();
      const { left, top, bottom } = view.coordsAtPos(
        Math.min(at ?? view.state.selection.head, view.state.doc.content.size),
      );
      return new DOMRect(left, top, 0, bottom - top);
    } catch {
      return view.dom.getBoundingClientRect();
    }
  };
  storage.picker ??= new DuePicker(view.dom.ownerDocument);
  // The tasks are found again when a day is picked: a sync may have moved them meanwhile, and the
  // places are carried through every change.
  let places = lines.map(({ pos }) => pos);
  const follow = ({ transaction }: { transaction: { mapping: { map(pos: number): number } } }) => {
    places = places.map((pos) => transaction.mapping.map(pos));
  };
  editor.on('transaction', follow);
  // An empty transaction, so what follows the editor (Android's Back) hears the menu open and close.
  const told = () => {
    if (!editor.isDestroyed) view.dispatch(view.state.tr.setMeta('addToHistory', false));
  };
  storage.picker.open({
    anchor: { getBoundingClientRect: anchorRect, contextElement: view.dom },
    today: storage.today(),
    due: dates.size === 1 ? [...dates][0]! : null,
    refocus: () => {
      // A tap on a chip while reading brings up no keyboard.
      if (writing && !editor.isDestroyed) view.focus();
    },
    closed: () =>
      queueMicrotask(() => {
        editor.off('transaction', follow);
        told();
      }),
    pick: (due) => {
      if (editor.isDestroyed || !editor.isEditable) return;
      const { doc } = view.state;
      const now = places.flatMap((pos) =>
        pos < doc.content.size
          ? taskLinesIn(doc, pos + 1, pos + 1).filter((each) => each.pos === pos)
          : [],
      );
      setDue(view, now, due);
    },
  });
  told();
  return true;
}

/** Closes the due date menu if it is open (Back on Android); whether it was. */
export function closeDuePicker(editor: Editor): boolean {
  const picker = storageOf(editor)?.picker;
  if (!picker?.isOpen) return false;
  picker.close();
  return true;
}

export const duePickerOpen = (editor: Editor): boolean =>
  storageOf(editor)?.picker?.isOpen ?? false;

export const DueDate = Extension.create<DueDateOptions, DueDateStorage>({
  name: 'dueDate',

  addOptions() {
    return { today: undefined };
  },

  addStorage() {
    return { picker: null, today: this.options.today ?? deviceToday };
  },

  onDestroy() {
    const storage = storageOf(this.editor);
    storage?.picker?.close(false);
    if (storage) storage.picker = null;
  },

  addProseMirrorPlugins() {
    const { editor } = this;
    const today = () => (this.options.today ?? deviceToday)().toString();
    const drawn = (doc: PMNode, day: string): DueState => ({
      chips: DecorationSet.create(doc, chipsIn(doc, 0, doc.content.size, day)),
      today: day,
    });
    const chipAt = (event: Event) =>
      event.target instanceof Element ? event.target.closest('.pm-due') : null;
    return [
      new Plugin<DueState>({
        key: dueDateKey,
        state: {
          init: (_config, state) => drawn(state.doc, today()),
          apply: (tr, previous, _old, state) => {
            const day = tr.getMeta(dueDateKey) as string | undefined;
            if (day !== undefined) return drawn(state.doc, day);
            if (!tr.docChanged) return previous;
            let chips = previous.chips.map(tr.mapping, state.doc);
            // A task's box is on its item, so the item is read again with its line.
            const changed = changedNodes(
              state.doc,
              [tr],
              (node) => node.isTextblock || node.type.name === 'taskItem',
            );
            for (const [pos, node] of changed) {
              const end = pos + node.nodeSize;
              chips = chips.remove(chips.find(pos, end));
              chips = chips.add(state.doc, chipsIn(state.doc, pos, end, previous.today));
            }
            return { chips, today: previous.today };
          },
        },
        // A new day marks other dates late: looked at when the window is come back to.
        view: (view) => {
          const win = view.dom.ownerDocument.defaultView;
          const check = () => {
            const day = today();
            if (view.isDestroyed || dueDateKey.getState(view.state)?.today === day) return;
            view.dispatch(view.state.tr.setMeta(dueDateKey, day).setMeta('addToHistory', false));
          };
          win?.addEventListener('focus', check);
          return { destroy: () => win?.removeEventListener('focus', check) };
        },
        props: {
          decorations: (state) => dueDateKey.getState(state)?.chips,
          handleDOMEvents: {
            // Pressed while reading, the chip opens its menu and no more: no caret, no keyboard.
            mousedown: (view, event) => {
              if (event.button !== 0 || !chipAt(event) || view.hasFocus() || !view.editable)
                return false;
              event.preventDefault();
              return true;
            },
            click: (view, event) => {
              const chip = event.button === 0 ? chipAt(event) : null;
              if (!chip || !view.editable || !view.state.selection.empty) return false;
              event.preventDefault();
              return openDuePicker(editor, view.posAtDOM(chip, 0));
            },
          },
        },
      }),
    ];
  },
});
