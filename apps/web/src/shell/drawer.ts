import { createContext } from 'react';

/** The phone's navigation drawer (the sidebar), as the app bar's menu button sees it. */
export interface DrawerControl {
  readonly open: boolean;
  /** The drawer's element id. */
  readonly id: string;
  readonly show: () => void;
}

export const DrawerContext = createContext<DrawerControl | null>(null);
