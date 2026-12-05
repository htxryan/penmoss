/**
 * The folder tree draws only the rows around what shows (A1793): with thousands of rows open, a
 * row for each cost seconds to draw and every change to the tree drew them again. Every row is
 * one height (`.tree-row`), so where a row is follows from its index: the rows not drawn are
 * spacers of their height, and the scroll bar and positions are as if all were there.
 *
 * Some rows are drawn wherever they are (`pinned`): the one with the tab stop or focus, so focus
 * never falls out of the tree and the keys move on from it; the open note's, which the tree
 * scrolls to; a row being renamed or dragged.
 */
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** A tree of at most this many rows draws them all. */
export const VIRTUAL_FROM = 300;
/** Rows drawn beyond each edge of what shows, and the step the drawn rows move by. */
export const OVERSCAN = 30;
/** What is drawn before the rows' height is known: about a sidebar of rows. */
const FIRST_DRAW = 2 * OVERSCAN;

/** Rows `from` up to, not including, `to`. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

/** The part of the tree that shows, in pixels from its top. */
export interface View {
  readonly top: number;
  readonly bottom: number;
}

/**
 * The rows drawn, in order, as spans that neither touch nor overlap: every row when there are
 * few; otherwise the rows that show and `OVERSCAN` more each way (from a multiple of `OVERSCAN`,
 * so a scroll redraws only every so many rows), or the first rows while the rows' height or the
 * view is unknown (nothing laid out yet, or the tree hidden), and each pinned one.
 */
export function drawnSpans(
  count: number,
  view: View | null,
  rowHeight: number,
  pinned: readonly number[],
): Span[] {
  if (count <= VIRTUAL_FROM) return count > 0 ? [{ from: 0, to: count }] : [];
  let from = 0;
  let to = Math.min(count, FIRST_DRAW);
  if (view && rowHeight > 0) {
    const first = Math.floor(Math.max(0, view.top) / rowHeight);
    const last = Math.ceil(Math.max(0, view.bottom) / rowHeight);
    from = Math.max(0, Math.floor(first / OVERSCAN) * OVERSCAN - OVERSCAN);
    to = Math.min(count, Math.ceil(last / OVERSCAN) * OVERSCAN + OVERSCAN);
    if (to <= from) {
      // Nothing of the tree shows (scrolled past it): its last rows, if it is above the view.
      from = Math.max(0, Math.min(from, count - OVERSCAN));
      to = Math.min(count, from + OVERSCAN);
    }
  }
  const spans: Span[] = [{ from, to }];
  for (const index of pinned) {
    if (Number.isInteger(index) && index >= 0 && index < count) {
      spans.push({ from: index, to: index + 1 });
    }
  }
  spans.sort((a, b) => a.from - b.from);
  const merged: Span[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span.from <= last.to) {
      merged[merged.length - 1] = { from: last.from, to: Math.max(last.to, span.to) };
    } else {
      merged.push(span);
    }
  }
  return merged;
}

/** The ancestors that clip what of `element` shows: those that scroll or hide overflow. */
function clippers(element: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let each = element.parentElement; each; each = each.parentElement) {
    const style = getComputedStyle(each);
    if (style.overflowY !== 'visible' || style.overflowX !== 'visible') out.push(each);
  }
  return out;
}

/** What of `element` shows, in pixels from its top, inside `clipping` and the window. */
function viewOf(element: HTMLElement, clipping: readonly HTMLElement[]): View {
  let top = 0;
  let bottom = window.innerHeight;
  for (const each of clipping) {
    const rect = each.getBoundingClientRect();
    top = Math.max(top, rect.top);
    bottom = Math.min(bottom, rect.bottom);
  }
  const at = element.getBoundingClientRect().top;
  return { top: top - at, bottom: bottom - at };
}

/** One row's height in the tree: 0 while none is drawn, or nothing is laid out. */
function rowHeightIn(tree: HTMLElement): number {
  const row = tree.querySelector<HTMLElement>('.tree-row');
  return row ? row.getBoundingClientRect().height : 0;
}

const sameSpans = (a: readonly Span[], b: readonly Span[]) =>
  a.length === b.length && a.every((span, i) => span.from === b[i]!.from && span.to === b[i]!.to);

/**
 * The rows of `treeRef`'s tree to draw, of `count`, kept to what shows as it scrolls, resizes or
 * changes; and their height, for the spacers between. `pinned` are indices drawn always.
 */
export function useDrawnRows(
  treeRef: RefObject<HTMLElement | null>,
  count: number,
  pinned: readonly number[],
): { readonly spans: readonly Span[]; readonly rowHeight: number } {
  const [rowHeight, setRowHeight] = useState(0);
  const [view, setView] = useState<View | null>(null);
  const clipping = useRef<HTMLElement[] | null>(null);
  const frame = useRef(0);
  const pinnedKey = pinned.join(',');
  const pinnedNow = useRef(pinned);
  pinnedNow.current = pinned;

  const spans = drawnSpans(count, view, rowHeight, pinned);
  const spansNow = useRef(spans);
  spansNow.current = spans;

  /** Reads where the tree is and what of it shows; draws again only when that changes the rows. */
  const measure = useCallback(() => {
    const tree = treeRef.current;
    if (!tree || count <= VIRTUAL_FROM) return;
    const height = rowHeightIn(tree);
    // Hidden (an icon rail, a folded section) or not laid out: what was drawn stays.
    if (height <= 0) return;
    clipping.current ??= clippers(tree);
    const next = viewOf(tree, clipping.current);
    setRowHeight(height);
    setView((previous) => {
      if (!previous) return next;
      const before = drawnSpans(count, previous, height, pinnedNow.current);
      const after = drawnSpans(count, next, height, pinnedNow.current);
      return sameSpans(before, after) ? previous : next;
    });
  }, [treeRef, count]);

  // Before the first paint and whenever the rows change: no flash of rows in the wrong place.
  useLayoutEffect(() => {
    measure();
  }, [measure, pinnedKey]);

  useLayoutEffect(() => {
    if (count <= VIRTUAL_FROM) return;
    const tree = treeRef.current;
    if (!tree) return;
    const soon = () => {
      if (frame.current) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        measure();
      });
    };
    // A scroll of any ancestor (scroll events do not bubble, but they are captured), the window's
    // size, and the tree's own (the sidebar resized, folded or unfolded).
    const again = () => {
      clipping.current = null;
      soon();
    };
    document.addEventListener('scroll', soon, { capture: true, passive: true });
    window.addEventListener('resize', again);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(again);
    observer?.observe(tree);
    if (tree.parentElement) observer?.observe(tree.parentElement);
    return () => {
      document.removeEventListener('scroll', soon, { capture: true });
      window.removeEventListener('resize', again);
      observer?.disconnect();
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [treeRef, count, measure]);

  return { spans, rowHeight };
}
