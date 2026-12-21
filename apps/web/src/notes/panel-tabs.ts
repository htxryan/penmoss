/**
 * What a note's side panel shows (T51, A936): re-exports the tab list from `@penmoss/core/panel-tabs`
 * and keeps the per-device preference for the last shown tab.
 */
import { PANEL_TABS, type NotePanelTab } from '@penmoss/core/panel-tabs';
import { devicePref } from '../device-pref';

export { PANEL_TABS, type NotePanelTab };

const PANEL_TAB_KEY = 'penmoss.notePanelTab';

/** The side panel's tab last shown on this device (Metadata until one is). */
export const panelTabPref = devicePref<NotePanelTab>(PANEL_TAB_KEY, {
  parse: (stored) => PANEL_TABS.find((entry) => entry.tab === stored)?.tab ?? 'info',
  serialise: (tab) => tab,
});
