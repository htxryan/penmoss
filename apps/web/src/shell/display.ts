import { sidebarSetting, sidebarShows, type SidebarItem } from '@penmoss/core/display';
import { useCallback } from 'react';
import { useAppSettings } from '../sources/hooks';

/**
 * Settings → Sidebar (T42, #104 item 7, A576; PEN-146): which sidebar shortcuts show, on the
 * sidebar and its rail, and a way to change one. The app's own settings, the Journal notebook's,
 * like the theme (A827), whichever notebook is in context.
 */
export function useSidebarDisplay(): {
  readonly shows: (item: SidebarItem) => boolean;
  readonly set: (item: SidebarItem, shown: boolean) => void;
  /** Settings can change now: this device's copy is read. */
  readonly canChange: boolean;
} {
  const { workspace, settings, loaded } = useAppSettings();
  // Shown is stored as true, not removed: another device's older "hidden" must not win.
  const set = useCallback(
    (item: SidebarItem, shown: boolean) => workspace.setSetting(sidebarSetting(item), shown),
    [workspace],
  );
  return {
    shows: (item) => sidebarShows(settings, item),
    set,
    canChange: loaded,
  };
}
