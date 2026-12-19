/**
 * What a tab strip, a tab's menu and a page need of the tabs (PEN-140, PEN-368): the window's
 * controller offers it for the focused pane, and each pane's `GroupTabs` view for its own.
 */
import type { SplitDirection } from './layout';
import type { PanelState, TabsState } from './state';

export interface TabsApi {
  /** The tabs, a stable value until they change (a `useSyncExternalStore` snapshot). */
  readonly getState: () => TabsState;
  readonly subscribe: (listener: () => void) => () => void;
  activate(id: string): void;
  close(id?: string, options?: { readonly fromKey?: boolean }): void;
  closeOthers(id?: string): void;
  closeRight(id?: string): void;
  duplicate(id?: string): void;
  move(id: string, to: number): void;
  setPinned(id: string, pinned: boolean): void;
  remember(id: string, path: string, change: { scrollTop?: number; panel?: PanelState }): void;
  open(path: string, background: boolean): void;
  openAt(path: string, at: number): void;
  /** The page Back (-1) or Forward (1) would show in the active tab, or null. */
  target(delta: 1 | -1): string | null;
  askNewTab(): void;
  leaveSettings(): boolean;
  /** A tab from another pane moved here at `at` (a drop on this strip). */
  adopt(id: string, at?: number): void;
  /** Split Right (`row`) or Split Down (`column`) with tab `tabId`, the active one by default. */
  split(direction: SplitDirection, tabId?: string): void;
}
