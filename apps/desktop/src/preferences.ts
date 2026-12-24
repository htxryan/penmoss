/**
 * This Mac's own preferences (preferences.json beside the app's data): the capture hotkey (T30),
 * the windows' theme (T28), the compact title bar (T47) and the menu bar icon (T51). None is
 * synced: each is about this machine. Written whole, through a temp file, readable only by its
 * owner.
 */
import { readFileSync } from 'node:fs';
import { parseWindowTheme, type WindowTheme } from './theme';
import { writeFileAtomicSync } from './atomic-file';
import { parseZoom } from './zoom';

export interface Preferences {
  readonly captureHotkey?: string;
  /** The page's theme, for the windows' background (T28). */
  readonly windowTheme?: WindowTheme;
  /**
   * The compact title bar (T47, A724): this Mac's own choice, never synced. Absent is on, the
   * default; only `false` turns it off.
   */
  readonly compactTitleBar?: boolean;
  /**
   * The menu bar icon (T51 item 17, A945): this Mac's own choice, never synced. Absent is on,
   * the default since T53 (item 6, A976); only `false` hides it.
   */
  readonly menuBarIcon?: boolean;
  /** How large the app is drawn (zoom.ts, A2056). Absent is 1, the actual size. */
  readonly zoom?: number;
}

export function loadPreferences(file: string): Preferences {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    const windowTheme = parseWindowTheme(raw['windowTheme']);
    return {
      ...(typeof raw['captureHotkey'] === 'string' ? { captureHotkey: raw['captureHotkey'] } : {}),
      ...(windowTheme ? { windowTheme } : {}),
      ...(typeof raw['compactTitleBar'] === 'boolean'
        ? { compactTitleBar: raw['compactTitleBar'] }
        : {}),
      ...(typeof raw['menuBarIcon'] === 'boolean' ? { menuBarIcon: raw['menuBarIcon'] } : {}),
      ...(parseZoom(raw['zoom']) !== 1 ? { zoom: parseZoom(raw['zoom']) } : {}),
    };
  } catch {
    return {};
  }
}

export function savePreferences(file: string, preferences: Preferences): void {
  writeFileAtomicSync(file, JSON.stringify(preferences));
}
