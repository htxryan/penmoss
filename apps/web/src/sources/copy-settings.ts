import { BOOKMARKS_SETTING, QUICK_ACCESS_SETTING } from '@penmoss/core/quick-access';
import { GRAPH_VIEW_SETTING, isLocalSetting, PLUGIN_SETTING_PREFIX } from '@penmoss/core/settings';
import { ICON_SETTING_PREFIX } from '@penmoss/core/item-icons';
import { BADGE_SETTINGS } from './badge';
import { bestEffort } from '@penmoss/core/best-effort';

/**
 * Settings copied from one notebook to another (Quanta feedback 3, item 10; A1137): the
 * primary notebook's Daily Notes, Quick Capture, Symbols, keyboard shortcuts and the rest, written into another notebook so
 * it reads the same if it becomes the primary, or on a device where it is. Quick Access is not
 * copied: its pins are the primary notebook's own notes. Nor is the badge (PEN-140): it names
 * the notebook it belongs to, nor an icon (PEN-371): its note, folder or tag is its own notebook's,
 * nor the graph's view (PEN-379): its searches and folder are about the notebook's own notes;
 * nor a plugin's settings (`plugin.<id>`), which follow their own notebook.
 */
let cachedNotCopied: ReadonlySet<string> | null = null;
const notCopiedSet = (): ReadonlySet<string> =>
  (cachedNotCopied ??= new Set([
    QUICK_ACCESS_SETTING,
    BOOKMARKS_SETTING,
    GRAPH_VIEW_SETTING,
    ...BADGE_SETTINGS,
  ]));

/** Not copied: Quick Access, the badge, the icons, the graph's view, plugins' settings, and the look and layout, which stay on each device (A1626). */
const notCopied = (key: string): boolean =>
  notCopiedSet().has(key) ||
  isLocalSetting(key) ||
  key.startsWith(ICON_SETTING_PREFIX) ||
  key.startsWith(PLUGIN_SETTING_PREFIX);

export interface SettingsHolder {
  settings(): Record<string, unknown>;
  setSetting(key: string, value: unknown): void;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Makes `to`'s settings `from`'s: each one that differs is written, and each `from` does not
 * have is removed. Returns how many changed (0 when they already match, so nothing commits).
 */
export function copySettings(from: SettingsHolder, to: SettingsHolder): number {
  const source = from.settings();
  const target = to.settings();
  let changed = 0;
  for (const [key, value] of Object.entries(source)) {
    if (notCopied(key) || same(target[key], value)) continue;
    to.setSetting(key, value);
    changed += 1;
  }
  for (const key of Object.keys(target)) {
    if (notCopied(key) || key in source) continue;
    to.setSetting(key, undefined);
    changed += 1;
  }
  return changed;
}

/** This Mac's choice to keep every other notebook's settings in step with the primary's. */
export const IN_STEP_KEY = 'penmoss.settingsInStep';

export function readInStep(storage: Pick<Storage, 'getItem'> | null): boolean {
  try {
    return storage?.getItem(IN_STEP_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeInStep(storage: Pick<Storage, 'setItem' | 'removeItem'> | null, on: boolean) {
  bestEffort(() => {
    if (on) storage?.setItem(IN_STEP_KEY, 'true');
    else storage?.removeItem(IN_STEP_KEY);
  });
}
