import { createContext, useCallback, useContext, useRef, useSyncExternalStore } from 'react';
import { mainTabs, type TabsController } from './controller';
import type { LayoutState } from './layout';
import type { TabsState } from './state';

const NONE = () => () => undefined;
const NULL = () => null;

/**
 * Which pane group the current subtree belongs to (PEN-368, PEN-408): null outside a pane, where
 * callers read and act on the focused pane.
 */
export const PaneGroupContext = createContext<string | null>(null);

/** The enclosing pane's group id, or null outside a pane. */
export function usePaneGroup(): string | null {
  return useContext(PaneGroupContext);
}

/** The main window's tabs controller; null in a note window, the capture window and tests without them. */
export function useTabs(): TabsController | null {
  return mainTabs();
}

/**
 * The tabs of `group` (or the enclosing pane's group, or the focused pane outside a pane) as they
 * are now; null where there are no tabs. Keeps the last seen snapshot while a closing pane unmounts.
 */
export function useTabsState(group?: string | null): TabsState | null {
  const tabs = mainTabs();
  const contextGroup = useContext(PaneGroupContext);
  const target = group === undefined ? contextGroup : group;
  const last = useRef<TabsState | null>(null);
  const getSnapshot = useCallback((): TabsState | null => {
    if (!tabs) return null;
    if (target === null) return tabs.getState();
    const current = tabs.getLayout().groups[target];
    if (current) {
      last.current = current;
      return current;
    }
    return last.current ?? tabs.getState();
  }, [tabs, target]);
  return useSyncExternalStore(tabs ? tabs.subscribe : NONE, getSnapshot, getSnapshot);
}

/** The main window's panes as they are now; null where there are none. */
export function useLayoutState(): LayoutState | null {
  const tabs = mainTabs();
  return useSyncExternalStore(
    tabs ? tabs.subscribe : NONE,
    tabs ? tabs.getLayout : NULL,
    tabs ? tabs.getLayout : NULL,
  );
}

/**
 * Where the open note's bar buttons go (PEN-140, A1505): the strip's right end in the main
 * window, which has no title row above the note. Null: the note keeps its own bar (a note window).
 */
export const TabStripEnd = createContext<HTMLElement | null>(null);

/** Where the note's bar buttons go now: the tab strip's end, or null for its title row. */
export function useStripEnd(): HTMLElement | null {
  return useContext(TabStripEnd);
}
