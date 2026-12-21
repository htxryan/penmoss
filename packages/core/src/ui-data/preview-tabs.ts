/**
 * The two tabs of Settings → Appearance, Sidebar and Note (A1633): data with no React, so both
 * the web app and the usage dashboard's Playback (PEN-178) draw the same tabs from this one
 * source.
 */
import type { IconName } from './icon-paths';

export type PreviewTab = 'settings' | 'preview';

export const PREVIEW_TABS: ReadonlyArray<{
  readonly tab: PreviewTab;
  readonly label: string;
  readonly icon: IconName;
}> = [
  { tab: 'settings', label: 'Settings', icon: 'settings' },
  { tab: 'preview', label: 'Preview', icon: 'eye' },
];
