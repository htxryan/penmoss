/**
 * One virtual window for the folder tree and base tables (A1793, PEN-409): draws only the rows
 * near what shows, replacing what is off-screen with pixel spacers so scrollbars and keyboard
 * focus stay intact even with thousands of rows.
 *
 * Two modes share the same rAF-coalesced viewport observer:
 * - `ancestor`: fixed-height rows clipped by scrolling ancestors (`FolderTree`, with `pinned`
 *   indices that always stay mounted for focus, selection, or inline rename).
 * - `self`: variable-height items inside their own scroll box (`TableView`, using binary search
 *   over cumulative pixel `offsets`).
 */
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';

/** A tree of at most this many rows draws them all. */
export const VIRTUAL_FROM = 300;
/** Rows drawn beyond each edge of what shows, and the step the drawn rows move by. */
export const OVERSCAN = 30;
/** What is drawn before the rows' height is known: about a sidebar of rows. */
const FIRST_DRAW = 2 * OVERSCAN;

/** Rows `from` up to, not including, `to`. */
interface Span {
  readonly from: number;
  readonly to: number;
}

/** The part of the list that shows, in pixels from its top. */
interface View {
  readonly top: number;
  readonly bottom: number;
}

/** Visible slice and spacer heights for a variable-height list (`offsetWindow`). */
interface OffsetWindow {
  readonly first: number;
  readonly last: number;
  readonly topSpacer: number;
  readonly bottomSpacer: number;
  readonly totalHeight: number;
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

/**
 * Binary-searches cumulative pixel `offsets` (`offsets.length === count + 1`, non-decreasing) for
 * the `[first, last)` window intersecting `[scrollTop - overscanPx, scrollTop + height + overscanPx)`.
 */
export function offsetWindow(
  offsets: readonly number[],
  scrollTop: number,
  height: number,
  overscanPx: number,
): OffsetWindow {
  const count = Math.max(0, offsets.length - 1);
  const totalHeight = offsets.at(-1) ?? 0;
  if (count === 0) {
    return { first: 0, last: 0, topSpacer: 0, bottomSpacer: 0, totalHeight };
  }
  const startY = Math.max(0, scrollTop - overscanPx);
  const endY = scrollTop + height + overscanPx;

  // Smallest `first` in [0, count] with `offsets[first + 1] > startY`.
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid + 1]! <= startY) lo = mid + 1;
    else hi = mid;
  }
  const first = lo;

  // Smallest `last` in [first, count] with `offsets[last] >= endY`.
  lo = first;
  hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid]! < endY) lo = mid + 1;
    else hi = mid;
  }
  const last = lo;

  const topSpacer = offsets[first] ?? 0;
  const bottomSpacer = Math.max(0, totalHeight - (offsets[last] ?? totalHeight));
  return { first, last, topSpacer, bottomSpacer, totalHeight };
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

/** One row's height matching `rowSelector`: 0 while none is drawn, or nothing is laid out. */
function rowHeightIn(container: HTMLElement, rowSelector: string): number {
  const row = container.querySelector<HTMLElement>(rowSelector);
  return row ? row.getBoundingClientRect().height : 0;
}

const sameSpans = (a: readonly Span[], b: readonly Span[]) =>
  a.length === b.length && a.every((span, i) => span.from === b[i]!.from && span.to === b[i]!.to);

interface AncestorVirtualOptions {
  readonly mode: 'ancestor';
  readonly ref: RefObject<HTMLElement | null>;
  readonly count: number;
  readonly rowSelector: string;
  readonly pinned: readonly number[];
}

interface SelfVirtualOptions {
  readonly mode: 'self';
  readonly ref: RefObject<HTMLElement | null>;
  readonly offsets: readonly number[];
  readonly overscanPx: number;
  readonly initialHeight?: number;
}

interface AncestorVirtualResult {
  readonly spans: readonly Span[];
  readonly rowHeight: number;
}

/**
 * Shared rAF-coalesced `ResizeObserver` + scroll observer used by both virtual-window modes.
 */
function useViewportObserver(
  enabled: boolean,
  ref: RefObject<HTMLElement | null>,
  ancestorMode: boolean,
  onScrollOrResize: (resized: boolean) => void,
): void {
  const frame = useRef(0);
  const callbackRef = useRef(onScrollOrResize);
  callbackRef.current = onScrollOrResize;

  useLayoutEffect(() => {
    if (!enabled) return;
    const element = ref.current;
    if (!element) return;
    let pendingResize = false;
    const soon = (resized: boolean) => {
      if (resized) pendingResize = true;
      if (frame.current) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        const wasResize = pendingResize;
        pendingResize = false;
        callbackRef.current(wasResize);
      });
    };
    const onScroll = () => soon(false);
    const onResize = () => soon(true);
    if (ancestorMode) {
      document.addEventListener('scroll', onScroll, { capture: true, passive: true });
      window.addEventListener('resize', onResize);
    } else {
      element.addEventListener('scroll', onScroll, { passive: true });
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onResize);
    observer?.observe(element);
    if (ancestorMode && element.parentElement) observer?.observe(element.parentElement);
    return () => {
      if (ancestorMode) {
        document.removeEventListener('scroll', onScroll, { capture: true });
        window.removeEventListener('resize', onResize);
      } else {
        element.removeEventListener('scroll', onScroll);
      }
      observer?.disconnect();
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [enabled, ref, ancestorMode]);
}

/** Whether the page is being printed: every row shows then, since paper does not scroll (A2054). */
function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);
  useLayoutEffect(() => {
    // Drawn before the event is over: a browser lays the paper out right after it.
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  return printing;
}

export function useVirtualWindow(options: AncestorVirtualOptions): AncestorVirtualResult;
export function useVirtualWindow(options: SelfVirtualOptions): OffsetWindow;
export function useVirtualWindow(
  options: AncestorVirtualOptions | SelfVirtualOptions,
): AncestorVirtualResult | OffsetWindow {
  const isAncestor = options.mode === 'ancestor';
  const count = isAncestor ? options.count : 0;
  const rowSelector = isAncestor ? options.rowSelector : '';
  const pinned = isAncestor ? options.pinned : [];
  const initialHeight = isAncestor ? 0 : (options.initialHeight ?? 800);

  const printing = usePrinting();
  const [rowHeight, setRowHeight] = useState(0);
  const [view, setView] = useState<View | null>(null);
  const [scroll, setScroll] = useState(() => ({ top: 0, height: initialHeight }));
  const clipping = useRef<HTMLElement[] | null>(null);
  const pinnedKey = pinned.join(',');
  const pinnedNow = useRef(pinned);
  pinnedNow.current = pinned;

  const measureAncestor = useCallback(() => {
    const element = options.ref.current;
    if (!element || count <= VIRTUAL_FROM) return;
    const height = rowHeightIn(element, rowSelector);
    // Hidden (an icon rail, a folded section) or not laid out: what was drawn stays.
    if (height <= 0) return;
    clipping.current ??= clippers(element);
    const next = viewOf(element, clipping.current);
    setRowHeight(height);
    setView((previous) => {
      if (!previous) return next;
      const before = drawnSpans(count, previous, height, pinnedNow.current);
      const after = drawnSpans(count, next, height, pinnedNow.current);
      return sameSpans(before, after) ? previous : next;
    });
  }, [options.ref, count, rowSelector]);

  const measureSelf = useCallback(() => {
    const element = options.ref.current;
    if (!element) return;
    const top = element.scrollTop;
    const height = element.clientHeight;
    setScroll((prev) => (prev.top === top && prev.height === height ? prev : { top, height }));
  }, [options.ref]);

  // Before the first paint and whenever the rows change: no flash of rows in the wrong place.
  useLayoutEffect(() => {
    if (isAncestor) measureAncestor();
    else measureSelf();
  }, [isAncestor, measureAncestor, measureSelf, pinnedKey]);

  useViewportObserver(
    isAncestor ? count > VIRTUAL_FROM : true,
    options.ref,
    isAncestor,
    (resized) => {
      if (isAncestor) {
        if (resized) clipping.current = null;
        measureAncestor();
      } else {
        measureSelf();
      }
    },
  );

  if (isAncestor) {
    return { spans: drawnSpans(count, view, rowHeight, pinned), rowHeight };
  }
  const { offsets, overscanPx } = options;
  if (printing) return offsetWindow(offsets, 0, offsets.at(-1) ?? 0, overscanPx);
  return offsetWindow(offsets, scroll.top, scroll.height, overscanPx);
}
