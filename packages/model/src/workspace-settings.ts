/**
 * The WorkspaceDoc's settings (A827, A1014, A1741): one flat `settings` map of `<map>/<key>` →
 * JSON value, where `<map>` is `notebook` (the notebook's own keys) or `device` (the devices that
 * use it), and, from before A1741, `desktop` and `mobile`, where the Macs and the phones kept
 * their own keyboard shortcuts. Flat on purpose: see `./workspace`.
 */
import { isNotebookSetting, SHORTCUT_SETTING_PREFIX } from '@penmoss/core/settings';
import * as Y from '@y/y';
import { WorkspaceError } from './workspace';

const WORKSPACE_SETTINGS = 'settings';

const settingKey = (map: string, key: string) => `${map}/${key}`;

/** The settings in one map (`notebook`, `device`, or an old shortcut copy), by key. */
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
 * Where the Macs (`desktop`) and the phones (`mobile`) kept their own keyboard shortcuts before
 * A1741 (A1605). Every device now reads one copy, the device map's, with these over it, the
 * Macs' winning, until that shortcut is changed again: the change clears them. Their look and
 * layout values there are unread since A1626.
 */
const OLD_SHORTCUT_COPIES = ['mobile', 'desktop'] as const;

const isShortcut = (key: string) => key.startsWith(SHORTCUT_SETTING_PREFIX);

/**
 * The device map, without the notebook's own keys (a client may once have put one there), and
 * with the shortcuts the Macs or the phones kept apart before A1741 over it (the Macs' winning;
 * a null there is "back to the default").
 */
export function deviceSettings(doc: Y.Doc): Record<string, unknown> {
  const device = readSettings(doc, DEVICE_MAP);
  for (const key of Object.keys(device)) if (isNotebookSetting(key)) delete device[key];
  for (const copy of OLD_SHORTCUT_COPIES) {
    for (const [key, value] of Object.entries(readSettings(doc, copy))) {
      if (!isShortcut(key)) continue;
      if (value === null) delete device[key];
      else device[key] = value;
    }
  }
  return device;
}

/** The settings as every client reads them: the device's, with the notebook's own over them. */
export function mergedSettings(doc: Y.Doc): Record<string, unknown> {
  const notebook = readSettings(doc, NOTEBOOK_MAP);
  for (const key of Object.keys(notebook)) if (!isNotebookSetting(key)) delete notebook[key];
  return { ...deviceSettings(doc), ...notebook };
}

/**
 * Sets one setting in the map it belongs to (undefined removes it). A shortcut also clears the
 * copies the Macs and the phones kept before A1741, so the one written is the one every device
 * reads.
 */
export function writeSetting(
  doc: Y.Doc,
  key: string,
  value: unknown,
  origin: unknown = null,
): void {
  doc.transact(() => {
    setSetting(doc, isNotebookSetting(key) ? NOTEBOOK_MAP : DEVICE_MAP, key, value, origin);
    if (isShortcut(key))
      for (const copy of OLD_SHORTCUT_COPIES) setSetting(doc, copy, key, undefined, origin);
  }, origin);
}
