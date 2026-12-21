/**
 * Search Settings (PEN-146): builds the Mac/web settings index from `@penmoss/core/settings-index`
 * with Mac analytics copy from `@penmoss/analytics`.
 */
import { analyticsCopy } from '@penmoss/analytics';
import type { PluginFeature } from '@penmoss/core/plugin-features';
import {
  PRIVACY_DATA_ICON,
  SETTINGS_GROUPS,
  SETTINGS_PAGES,
  buildSettingsIndex,
  searchSettings as searchSettingsInCore,
  settingId,
  type SettingEntry,
  type SettingMatch,
  type SettingsSection,
} from '@penmoss/core/settings-index';

export {
  PRIVACY_DATA_ICON,
  SETTINGS_GROUPS,
  SETTINGS_PAGES,
  settingId,
  type SettingEntry,
  type SettingMatch,
};

/** Every setting a query can find, page by page in the nav's order. */
export const SETTINGS_INDEX: readonly SettingEntry[] = buildSettingsIndex((key) =>
  analyticsCopy(key, 'mac'),
);

export function searchSettings(
  query: string,
  available: ReadonlySet<SettingsSection> | readonly SettingsSection[] = SETTINGS_PAGES.map(
    (page) => page.id,
  ),
  index: readonly SettingEntry[] = SETTINGS_INDEX,
  featureOn: (feature: PluginFeature) => boolean = () => true,
): SettingMatch[] {
  return searchSettingsInCore(query, index, available, featureOn);
}
