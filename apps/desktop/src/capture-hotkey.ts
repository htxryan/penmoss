/** The capture hotkey (T30, A226): registered for the whole system, kept in preferences. */
import { KEYS_PATTERN, type Props } from '@penmoss/analytics';
import {
  defaultCaptureHotkey,
  HotkeyChangeGate,
  hotkeyCombo,
  normaliseHotkey,
  registrationCertain,
} from './hotkey';
import type { Preferences } from './preferences';
import type { SettingRecorder } from './setting-events';

export interface HotkeyState {
  readonly accelerator: string;
  readonly registered: boolean;
  /** False on a Mac: registered may still mean another app takes the keys first. */
  readonly certain: boolean;
}

export interface CaptureHotkeyDeps {
  readonly platform: NodeJS.Platform;
  readonly globalShortcut: {
    register(accelerator: string, callback: () => void): boolean;
    isRegistered(accelerator: string): boolean;
    unregister(accelerator: string): void;
  };
  readonly state: { preferences: Preferences };
  readonly preferencesFile: () => string;
  readonly savePreferences: (file: string, preferences: Preferences) => void;
  readonly recordSetting: SettingRecorder;
  readonly recordCommand: (name: string, props: Props) => void;
  readonly showCapture: () => void;
  readonly onChanged: () => void;
  readonly log: (message: string) => void;
}

export interface CaptureHotkeyController {
  /** Only Settings → Quick Capture may change it, just after a key press or click. */
  readonly gate: HotkeyChangeGate;
  /** The hotkey as it is now. */
  current(): HotkeyState;
  set(input: string): HotkeyState & { error?: string };
  /** Registers this Mac's stored choice, or the default, as the app starts. */
  start(): void;
}

export function createCaptureHotkey(deps: CaptureHotkeyDeps): CaptureHotkeyController {
  const certain = registrationCertain(deps.platform);
  let hotkey: HotkeyState = {
    accelerator: defaultCaptureHotkey(deps.platform),
    registered: false,
    certain,
  };
  const gate = new HotkeyChangeGate();

  /**
   * The hotkey was pressed (PEN-137): recorded as the command it runs, Quick Capture, from the
   * hotkey, with its normalised keys and whether they are this Mac's own choice (O8).
   */
  function captureFromHotkey(accelerator: string): void {
    const keys = hotkeyCombo(accelerator, deps.platform);
    deps.recordCommand('app.capture', {
      source: 'hotkey',
      ...(keys && KEYS_PATTERN.test(keys) ? { keys } : {}),
      custom: accelerator !== defaultCaptureHotkey(deps.platform),
    });
    deps.showCapture();
  }

  /** Registers the hotkey, and checks it took where the system can say so. */
  function registerHotkey(accelerator: string): boolean {
    try {
      return (
        deps.globalShortcut.register(accelerator, () => captureFromHotkey(accelerator)) &&
        deps.globalShortcut.isRegistered(accelerator)
      );
    } catch {
      return false;
    }
  }

  return {
    gate,
    current: () => hotkey,
    set(input: string): HotkeyState & { error?: string } {
      const parsed = normaliseHotkey(input, deps.platform);
      if ('error' in parsed) return { ...hotkey, error: parsed.error };
      if (parsed.accelerator === hotkey.accelerator && hotkey.registered) return hotkey;
      if (hotkey.registered) deps.globalShortcut.unregister(hotkey.accelerator);
      if (!registerHotkey(parsed.accelerator)) {
        hotkey = { ...hotkey, registered: hotkey.registered && registerHotkey(hotkey.accelerator) };
        return { ...hotkey, error: `${parsed.accelerator} is taken by another app` };
      }
      hotkey = { accelerator: parsed.accelerator, registered: true, certain };
      deps.state.preferences = { ...deps.state.preferences, captureHotkey: parsed.accelerator };
      deps.savePreferences(deps.preferencesFile(), deps.state.preferences);
      // Once saved (PEN-175): only that the keys changed (`changed: true`), never which keys.
      deps.recordSetting('capture.hotkey', null);
      // Quick Capture in the menu bar icon's menu shows the new keys.
      deps.onChanged();
      return hotkey;
    },
    start(): void {
      // A stored choice is checked again (the file is only this Mac's, but it is still input).
      const stored = normaliseHotkey(deps.state.preferences.captureHotkey ?? '', deps.platform);
      const wanted =
        'accelerator' in stored ? stored.accelerator : defaultCaptureHotkey(deps.platform);
      hotkey = { accelerator: wanted, registered: registerHotkey(wanted), certain };
      if (!hotkey.registered) deps.log(`the capture hotkey ${wanted} is taken by another app`);
    },
  };
}
