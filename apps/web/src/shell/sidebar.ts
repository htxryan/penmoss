/**
 * The collapsed sidebar (T41, A508): an icon rail with the sidebar's top row as a column (New
 * Note, the shortcuts, Quick Access's pin; `SidebarShortcuts`), and no note list, calendar or
 * tags. Remembered
 * on this device, like the Info panel: how much room the sidebar gets depends
 * on the window, not on the person. A phone has its drawer instead.
 */
import { devicePref, useDevicePref } from '../device-pref';

const SIDEBAR_KEY = 'penmoss.sidebar';

const collapsed = devicePref(SIDEBAR_KEY, {
  parse: (stored) => stored === 'collapsed',
  serialise: (on) => (on ? 'collapsed' : null),
});

/** The same choice outside React (a saved workspace restores it, PEN-374). */
export const sidebarCollapsedPref = collapsed;

export function useSidebarCollapsed(): readonly [boolean, (collapsed: boolean) => void] {
  return useDevicePref(collapsed);
}
