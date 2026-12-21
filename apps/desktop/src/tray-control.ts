/**
 * The menu bar icon (T51 item 17, A945): shown while this Mac's preference says so, with the
 * Quick Access notes the main window's page sent (A946).
 */
import type { BrowserWindow, MenuItemConstructorOptions } from 'electron';
import type { HotkeyState } from './capture-hotkey';
import type { MainDelivery } from './main-inbox';
import type { Preferences } from './preferences';
import type { SettingRecorder } from './setting-events';
import { pinPath, trayMenuTemplate, type QuickAccessPin } from './tray';

interface TrayHandle {
  setContextMenu(template: MenuItemConstructorOptions[]): void;
  destroy(): void;
}

export interface TrayControlDeps {
  readonly mac: boolean;
  readonly macWindows: boolean;
  readonly state: { preferences: Preferences; readonly holdingInput: boolean };
  readonly preferencesFile: () => string;
  readonly savePreferences: (file: string, preferences: Preferences) => void;
  readonly currentHotkey: () => HotkeyState;
  readonly recordSetting: SettingRecorder;
  readonly recordMenu: (name: string) => void;
  readonly showCapture: () => void;
  readonly openInMain: (path: string | null) => BrowserWindow;
  readonly deliverToMain: (window: BrowserWindow, item: MainDelivery) => void;
  readonly createTray: () => TrayHandle;
  readonly log: (message: string) => void;
}

export interface TrayController {
  /** Shows, rebuilds or removes the menu bar icon to match the preference and the pins. */
  refresh(): void;
  /** Settings → Quick Capture → Show in the Menu Bar (A945): saved for this Mac, then applied. */
  setMenuBarIcon(shown: boolean): boolean;
  /** The Quick Access notes the main window's page sent (A946): the menu lists them. */
  setQuickAccess(pins: readonly QuickAccessPin[]): void;
  /** For the Playwright suite: the menu (null while it is off), and whether the icon shows. */
  menu(): MenuItemConstructorOptions[] | null;
  shown(): boolean;
}

export function createTrayControl(deps: TrayControlDeps): TrayController {
  /** The menu bar icon, while the preference shows it (on a Mac only: the suite keeps the menu). */
  let tray: TrayHandle | null = null;
  /** The menu it shows, or null while it is off (the Playwright suite reads it). */
  let trayTemplate: MenuItemConstructorOptions[] | null = null;
  /** The Quick Access notes the main window's page sent last (A946), kept while it is closed. */
  let quickAccessPins: readonly QuickAccessPin[] = [];

  /**
   * Runs a page command in the main window (shown, or made again), not the window in front:
   * Open Today's Journal opens there, whichever window was in front.
   */
  function runInMain(id: string): void {
    if (deps.state.holdingInput) return;
    deps.deliverToMain(deps.openInMain(null), { kind: 'command', id });
  }

  /** The icon's menu as it should be now; null while the preference is off. */
  function wantedTrayTemplate(): MenuItemConstructorOptions[] | null {
    if (!deps.macWindows || deps.state.preferences.menuBarIcon === false) return null;
    const hotkey = deps.currentHotkey();
    // Each item is recorded by its catalogue name (PEN-137), never a note's id or title.
    return trayMenuTemplate(quickAccessPins, hotkey.registered ? hotkey.accelerator : null, {
      capture: () => {
        deps.recordMenu('tray.capture');
        deps.showCapture();
      },
      today: () => {
        deps.recordMenu('tray.today');
        runInMain('journal.today');
      },
      openNote: (id) => {
        deps.recordMenu('tray.quickAccess');
        if (!deps.state.holdingInput) deps.openInMain(pinPath(id));
      },
      showMain: () => {
        deps.recordMenu('tray.open');
        deps.openInMain(null);
      },
    });
  }

  /**
   * Shows, rebuilds or removes the menu bar icon to match the preference and the pins. The icon
   * is a template image (`dist/tray/trayTemplate.png` and `@2x`), so macOS draws it to suit a
   * light or dark menu bar. Off a Mac (the suite under xvfb) only the menu is kept, not an icon.
   */
  function refresh(): void {
    trayTemplate = wantedTrayTemplate();
    if (!trayTemplate) {
      tray?.destroy();
      tray = null;
      return;
    }
    if (!deps.mac) return;
    try {
      tray ??= deps.createTray();
      tray.setContextMenu(trayTemplate);
    } catch (error) {
      deps.log(`could not show the menu bar icon: ${String(error)}`);
    }
  }

  return {
    refresh,
    setMenuBarIcon(shown: boolean): boolean {
      const current = deps.state.preferences.menuBarIcon !== false;
      if (current !== shown) {
        const next = { ...deps.state.preferences, menuBarIcon: shown };
        try {
          deps.savePreferences(deps.preferencesFile(), next);
        } catch (error) {
          deps.log(`could not save the menu bar icon setting: ${String(error)}`);
          return current;
        }
        deps.state.preferences = next;
        // Recorded once it is saved (PEN-175); a save that failed records nothing.
        deps.recordSetting('menuBar.icon', shown);
      }
      refresh();
      return deps.state.preferences.menuBarIcon !== false;
    },
    setQuickAccess(pins: readonly QuickAccessPin[]): void {
      quickAccessPins = pins;
      refresh();
    },
    menu: () => trayTemplate,
    shown: () => tray !== null,
  };
}
