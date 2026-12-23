/**
 * A long list drawn as it is scrolled: its first rows, and more each time its end comes near.
 * For lists whose rows are of any height and hold no place to keep (`virtual-window.ts` draws the
 * folder tree and base tables). A list of every task in a notebook of 50,000 notes drew tens of
 * thousands of rows before the page showed.
 */
import { useCallback, useState, type ReactNode } from 'react';
import { ListEnd } from './ListEnd';

/** Rows drawn at first, and added each time. */
export const GROW_BY = 100;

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
