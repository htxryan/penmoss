/**
 * The WorkspaceDoc's settings (A827, A1014, A1605): one flat `settings` map of `<map>/<key>` →
 * JSON value, where `<map>` is `notebook` (the notebook's own keys), `device` (the devices that
 * use it) or a platform's own copy (`desktop`, `mobile`). Flat on purpose: see `./workspace`.
 */
import {
  isNotebookSetting,
  isPlatformSetting,
  type SettingsPlatform,
} from '@penmoss/core/settings';
import * as Y from '@y/y';
import { WorkspaceError } from './workspace';

const WORKSPACE_SETTINGS = 'settings';

const settingKey = (map: string, key: string) => `${map}/${key}`;

/** The settings in one map (`notebook`, `device`, or a platform's own copy), by key. */
export function readSettings(doc: Y.Doc, map: string): Record<string, unknown> {
  const prefix = settingKey(map, '');
  const settings: Record<string, unknown> = {};
  for (const [name, value] of doc.get(WORKSPACE_SETTINGS).attrEntries()) {
    const id = String(name);
    if (id.startsWith(prefix) && !(value instanceof Y.Node))
      settings[id.slice(prefix.length)] = value;
  }
  return settings;
}

/** Sets one setting in `map` (undefined removes it). Each key merges on its own. */
export function setSetting(
  doc: Y.Doc,
  map: string,
  key: string,
  value: unknown,
  origin: unknown = null,
): void {
  if (map.includes('/')) throw new WorkspaceError('Invalid settings map');
  const settings = doc.get(WORKSPACE_SETTINGS);
  doc.transact(() => {
    if (value === undefined) settings.deleteAttr(settingKey(map, key));
    else settings.setAttr(settingKey(map, key), value);
  }, origin);
}

/** Where a git notebook keeps its own settings (A827: `timeZone`, `template.*`). */
export const NOTEBOOK_MAP = 'notebook';
/** Where a git notebook keeps the settings of the devices that use it (A827, A1014). */
export const DEVICE_MAP = 'device';

/**
 * Where a platform keeps its own copy of the look and layout (PEN-156, A1605): `desktop/<key>` for
 * the Macs and browsers, `mobile/<key>` for the phones, beside the shared `device/<key>`. A null
 * there is that platform's "back to the default", which the shared value doesn't override.
 */
const platformMap = (platform: SettingsPlatform): string => platform;

/**
 * The device map, without the notebook's own keys (a client may once have put one there). With a
 * platform, its own copy of each per-platform key lies over the shared one (A1605): its value, or
 * nothing for its null; a key it has no copy of shows the shared value.
 */
export function deviceSettings(doc: Y.Doc, platform?: SettingsPlatform): Record<string, unknown> {
  const device = readSettings(doc, DEVICE_MAP);
  for (const key of Object.keys(device)) if (isNotebookSetting(key)) delete device[key];
  if (platform === undefined) return device;
  for (const [key, value] of Object.entries(readSettings(doc, platformMap(platform)))) {
    if (!isPlatformSetting(key)) continue;
    if (value === null) delete device[key];
    else device[key] = value;
  }
  return device;
}

/** The settings as every client reads them: the device's, with the notebook's own over them. */
export function mergedSettings(doc: Y.Doc, platform?: SettingsPlatform): Record<string, unknown> {
  const notebook = readSettings(doc, NOTEBOOK_MAP);
  for (const key of Object.keys(notebook)) if (!isNotebookSetting(key)) delete notebook[key];
  return { ...deviceSettings(doc, platform), ...notebook };
}

/**
 * Sets one setting in the map it belongs to (undefined removes it). With a platform, a
 * per-platform key goes to that platform's own copy and the shared value stays as it is (A1605);
 * undefined there is kept as null, so the default shows on this platform whatever the shared
 * value is.
 */
export function writeSetting(
  doc: Y.Doc,
  key: string,
  value: unknown,
  origin: unknown = null,
  platform?: SettingsPlatform,
): void {
  if (platform !== undefined && isPlatformSetting(key)) {
    setSetting(doc, platformMap(platform), key, value === undefined ? null : value, origin);
    return;
  }
  setSetting(doc, isNotebookSetting(key) ? NOTEBOOK_MAP : DEVICE_MAP, key, value, origin);
}
