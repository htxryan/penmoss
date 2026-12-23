/**
 * Undo and Redo for what is changed in a base: a cell edited, a card moved to another lane. Each
 * step is the notes it changed, with the property as it was and as it became. A note changed
 * again since (in its own page, on another device) keeps the newer value.
 */
import type { PropertyType, PropertyValue } from '@penmoss/core/properties';
import { readProperty, removeProperty, setProperty } from '@penmoss/model/properties';
import { type RefObject, useEffect, useMemo } from 'react';

export interface CellChange {
  readonly noteId: string;
  readonly name: string;
  /** Undefined takes the property off the note. */
  readonly value: PropertyValue | undefined;
  readonly type: PropertyType;
}

interface Done extends CellChange {
  before: PropertyValue | undefined;
}

type Doc = Parameters<typeof readProperty>[0];
/** The part of the notes service a change needs. */
interface Notes {
  editNote(id: string, edit: (doc: Doc) => void): Promise<void>;
}

const LIMIT = 100;
const same = (a: PropertyValue | undefined, b: PropertyValue | undefined) =>
  JSON.stringify(a) === JSON.stringify(b);

function put(doc: Doc, { name, type }: CellChange, value: PropertyValue | undefined): void {
  if (value === undefined) removeProperty(doc, name);
  else setProperty(doc, name, value, null, type === 'other' ? undefined : type);
}

export class CellHistory {
  private done: Done[][] = [];
  private undone: Done[][] = [];

  /** Makes the changes as one step. */
  async change(notes: Notes, changes: readonly CellChange[]): Promise<void> {
    const step: Done[] = changes.map((each) => ({ ...each, before: each.value }));
    this.done.push(step);
    if (this.done.length > LIMIT) this.done.shift();
    this.undone = [];
    await Promise.all(
      step.map((each) =>
        notes.editNote(each.noteId, (doc) => {
          each.before = readProperty(doc, each.name);
          put(doc, each, each.value);
        }),
      ),
    );
  }

  /** Puts the last step back (or, with `again`, makes the last undone one again). */
  async undo(notes: Notes, again = false): Promise<void> {
    const step = (again ? this.undone : this.done).pop();
    if (!step) return;
    (again ? this.done : this.undone).push(step);
    await Promise.all(
      step.map((each) =>
        notes.editNote(each.noteId, (doc) => {
          const [from, to] = again ? [each.before, each.value] : [each.value, each.before];
          if (same(readProperty(doc, each.name), from)) put(doc, each, to);
        }),
      ),
    );
  }
}

const TYPING = 'textarea, select, [contenteditable], input:not([type="checkbox"])';

/** The base's history, with ⌘Z and ⇧⌘Z while the page has the keys and nothing is being typed. */
export function useCellHistory(
  notes: Notes,
  page: RefObject<HTMLElement | null>,
  failed: (error: unknown) => void,
): CellHistory {
  const history = useMemo(() => new CellHistory(), []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (event.key.toLowerCase() !== 'z' || event.defaultPrevented) return;
      const target = event.target as HTMLElement;
      const here =
        page.current?.contains(target) ||
        // A click on nothing leaves the keys with the window: this base's, when it is the only one.
        (target === document.body &&
          page.current !== null &&
          document.querySelectorAll('[data-testid="base-page"]').length === 1);
      if (!here || target.closest(TYPING)) return;
      event.preventDefault();
      history.undo(notes, event.shiftKey).catch(failed);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });
  return history;
}
