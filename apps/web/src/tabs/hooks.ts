import { createContext, useContext, useSyncExternalStore } from 'react';
import type { TabsApi } from './api';
import { mainTabs, type TabsController } from './controller';
import type { LayoutState } from './layout';
import type { TabsState } from './state';

const NONE = () => () => undefined;
const NULL = () => null;

/** The main window's tabs as they are now; null where there are none (a note window, a test). */
export function useTabsState(): TabsState | null {
  const tabs = useTabs();
  return useSyncExternalStore(
    tabs ? tabs.subscribe : NONE,
    tabs ? tabs.getState : NULL,
    tabs ? tabs.getState : NULL,
  );
}

/**
 * A pane's own tabs (PEN-368): its strip, its tab menu and its page reach its group through this;
 * outside a pane, the window's controller answers for the focused pane.
 */
export const TabsContext = createContext<TabsApi | null>(null);

/** The pane's tabs in context, else the main window's own (its focused pane). */
export function useTabs(): TabsApi | null {
  return useContext(TabsContext) ?? mainTabs();
}

/** The window's own controller (its commands, its watcher): every pane, not one. */
export function useWindowTabs(): TabsController | null {
  return mainTabs();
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
