/**
 * A long list drawn as it is scrolled: its first rows, and more each time its end comes near.
 * For lists whose rows are of any height and hold no place to keep (`virtual-window.ts` draws the
 * folder tree and base tables). A list of every task in a notebook of 50,000 notes drew tens of
 * thousands of rows before the page showed.
 */
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** Rows drawn at first, and added each time. */
export const GROW_BY = 100;
/** How near its end a list grows: a screen or so before it shows. */
const NEAR = '1200px';

/** The nearest ancestor that scrolls, whose edge the end comes near; null for the window. */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let each = element.parentElement; each; each = each.parentElement) {
    const { overflowY } = getComputedStyle(each);
    if (overflowY === 'auto' || overflowY === 'scroll') return each;
  }
  return null;
}

/**
 * How many of `count` rows to draw, and what to draw after them. `list` names what is listed (a
 * filter, a sort): another one starts from its first rows again.
 */
export function useGrowingList(
  count: number,
  list: string,
): { readonly drawn: number; readonly end: ReactNode } {
  const [state, setState] = useState({ list, drawn: GROW_BY });
  const drawn = Math.min(count, state.list === list ? state.drawn : GROW_BY);
  const grow = useCallback(
    () => setState({ list, drawn: Math.max(drawn, GROW_BY) + GROW_BY }),
    [list, drawn],
  );
  return {
    drawn,
    // Keyed by what is drawn: still near the view after growing, it grows again.
    end: drawn < count ? <ListEnd key={`${list}\n${drawn}`} onNear={grow} /> : null,
  };
}

function ListEnd({ onNear }: { readonly onNear: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onNear();
      },
      { root: scrollerOf(element), rootMargin: `${NEAR} 0px` },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [onNear]);
  return <div ref={ref} aria-hidden="true" data-testid="list-end" />;
}
