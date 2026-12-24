/**
 * Keyboard grid navigation for `TableView` (PEN-269, PEN-409): tracks the active `(r, c)` cell,
 * keeps it inside the current row/column bounds as results change, scrolls it into view on arrow
 * / Home / End / PageUp / PageDown, and activates links, buttons, or checkboxes on Enter / F2 / Space.
 * As in a spreadsheet, typing in a cell writes over its value, and Backspace or Delete empties it.
 * The arrows go on from a cell's own button or checkbox too (a picker closes back onto its button).
 */
import { useState, type KeyboardEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';

export function useTableGridKeys<TItem>({
  scroller,
  items,
  dataRows,
  offsets,
  rowHeight,
  columnCount,
  onClear,
}: {
  readonly scroller: RefObject<HTMLDivElement | null>;
  readonly items: readonly TItem[];
  readonly dataRows: readonly TItem[];
  readonly offsets: readonly number[];
  readonly rowHeight: number;
  readonly columnCount: number;
  /** Empties a cell's value, where it has one to empty. */
  readonly onClear: (row: number, column: number) => void;
}) {
  const [active, setActive] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const maxR = dataRows.length - 1;
  const r = Math.min(active.r, Math.max(0, maxR));
  const c = Math.min(active.c, Math.max(0, columnCount - 1));

  const focusCell = (row: number, column: number) => {
    setActive({ r: row, c: column });
    const element = scroller.current;
    if (!element) return;
    const index = items.indexOf(dataRows[row]!);
    const top = offsets[index]! + 34;
    const bottom = top + rowHeight;
    if (top < element.scrollTop + 34) element.scrollTop = top - 34;
    else if (bottom > element.scrollTop + element.clientHeight) {
      element.scrollTop = bottom - element.clientHeight + 40;
    }
    requestAnimationFrame(() =>
      element
        .querySelector<HTMLElement>(`[role="gridcell"][data-r="${row}"][data-c="${column}"]`)
        ?.focus(),
    );
  };

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const inCell = target.getAttribute('role') !== 'gridcell';
    if (
      inCell &&
      !target.matches('[role="gridcell"][data-r] :is(a, button, input[type="checkbox"])')
    )
      return;
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 400) / rowHeight) - 1);
    const moves: Record<string, [number, number]> = {
      ArrowUp: [r - 1, c],
      ArrowDown: [r + 1, c],
      ArrowLeft: [r, c - 1],
      ArrowRight: [r, c + 1],
      Home: event.metaKey || event.ctrlKey ? [0, 0] : [r, 0],
      End: event.metaKey || event.ctrlKey ? [maxR, columnCount - 1] : [r, columnCount - 1],
      PageUp: [r - page, c],
      PageDown: [r + page, c],
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      focusCell(
        Math.max(0, Math.min(maxR, move[0])),
        Math.max(0, Math.min(columnCount - 1, move[1])),
      );
      return;
    }
    if (inCell) return;
    if (event.key === 'Enter' || event.key === 'F2') {
      const control = target.querySelector<HTMLElement>('a, button, input');
      if (!control) return;
      event.preventDefault();
      control.click();
    } else if (event.key === ' ') {
      const check = target.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (check) {
        event.preventDefault();
        check.click();
      }
    } else if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      onClear(r, c);
    } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // The letter goes on to the field this opens, over the value selected in it.
      const button = target.querySelector<HTMLButtonElement>('button.bx-cellbtn');
      if (!button) return;
      flushSync(() => button.click());
      target.querySelector<HTMLInputElement>('input.bx-cellinput')?.select();
    }
  };

  return { r, c, setActive, onGridKeyDown };
}
