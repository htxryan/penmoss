/**
 * A note's panel closes when a split narrows its pane (Ryan's answer L7 on PEN-368): the pane split
 * and the new one beside it, whether the note view was there before the split or mounts with it.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { GroupTabs, mainTabs } from './controller';
import { useTabs } from './hooks';

/** How soon after a split a view mounting in a pane it narrowed still counts as split with it. */
const JUST_SPLIT_MS = 1500;

/** Calls `close` when a split narrows this view's pane, or has just done so as it mounts. */
export function useClosesOnSplit(close: () => void): void {
  const tabs = useTabs();
  const pane = tabs instanceof GroupTabs ? tabs.id : null;
  const latest = useRef(close);
  useLayoutEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    const controller = mainTabs();
    if (!controller || pane === null) return undefined;
    const now = controller.lastSplit();
    let seen = now.seq;
    if (now.groups.includes(pane) && Date.now() - now.at < JUST_SPLIT_MS) latest.current();
    return controller.subscribe(() => {
      const mark = controller.lastSplit();
      if (mark.seq === seen) return;
      seen = mark.seq;
      if (mark.groups.includes(pane)) latest.current();
    });
  }, [pane]);
}
