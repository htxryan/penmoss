/**
 * The compact title bar (T47; A724): reopening every main and note window for a new title-bar
 * style, with every dependency injected from `main.ts` so the flow is acyclic and unit-testable
 * without module mocks.
 */
import type { BrowserWindow, MessageBoxOptions } from 'electron';
import { mayReopen, type MacWindowState, type StoreResult } from './mac-window';
import type { Preferences } from './preferences';
import { appPath } from './security';
import type { SettingRecorder } from './setting-events';
import type { WindowKind } from './window-registry';
import type { Rect } from './window-state';

interface ReopenPlan {
  readonly bounds: Rect;
  readonly keepOnTop: boolean;
  readonly maximized: boolean;
  readonly fullScreen: boolean;
}

export interface TitleBarControllerDeps {
  readonly state: {
    preferences: Preferences;
    holdingInput: boolean;
    reopening: boolean;
    readonly quitting: boolean;
    readonly saveMainState: (() => void) | null;
  };
  readonly windows: {
    all(): readonly BrowserWindow[];
    readonly active: BrowserWindow | null;
    kindOf(contents: Electron.WebContents): WindowKind | null;
    remove(window: BrowserWindow): void;
  };
  readonly showMessageBox: (
    window: BrowserWindow,
    options: MessageBoxOptions,
  ) => Promise<{ readonly response: number }>;
  readonly preferencesFile: () => string;
  readonly savePreferences: (file: string, preferences: Preferences) => void;
  readonly storeNow: (window: BrowserWindow) => Promise<StoreResult>;
  readonly windowState: (window: BrowserWindow) => MacWindowState;
  readonly createMainWindow: (path: string) => BrowserWindow;
  readonly createNoteWindow: (
    path: string,
    from: BrowserWindow | null,
    again?: ReopenPlan,
  ) => BrowserWindow;
  readonly recordSetting: SettingRecorder;
  readonly log: (message: string) => void;
}

export interface TitleBarController {
  setCompactTitleBar(
    from: BrowserWindow,
    compact: boolean,
  ): Promise<{ compact: boolean; reopened: boolean }>;
}

/**
 * Keystrokes and menu commands are dropped while the windows store and reopen (A724), so
 * nothing typed after the save is lost when they close. Clicks still reach the page (blocking
 * them would let them fall through to the app behind): a click changes no text by itself.
 */
function holdInput(state: { holdingInput: boolean }, open: readonly BrowserWindow[]): () => void {
  const block = (event: Electron.Event) => event.preventDefault();
  for (const window of open) {
    if (!window.isDestroyed()) window.webContents.on('before-input-event', block);
  }
  state.holdingInput = true;
  return () => {
    state.holdingInput = false;
    for (const window of open) {
      if (!window.isDestroyed()) window.webContents.removeListener('before-input-event', block);
    }
  };
}

/**
 * Closes `open` (main and note windows whose notes are stored) and opens each again where it
 * was: the same page, place, pin, and maximized or full-screen state, each with the new title
 * bar (A724). The window that was in front opens last and comes to the front. One that cannot
 * be made again is logged, and the rest still open.
 */
function reopenWindows(deps: TitleBarControllerDeps, open: readonly BrowserWindow[]): void {
  const front = deps.windows.active;
  deps.state.saveMainState?.();
  const plans = open
    .filter((window) => !window.isDestroyed())
    .map((window) => ({
      kind: deps.windows.kindOf(window.webContents),
      path: appPath(window.webContents.getURL()) ?? '/',
      bounds: window.getNormalBounds(),
      keepOnTop: window.isAlwaysOnTop(),
      maximized: window.isMaximized(),
      fullScreen: deps.windowState(window).fullScreen,
      front: window === front,
    }));
  for (const window of open) {
    if (window.isDestroyed()) continue;
    window.destroy();
    // Whether or not `closed` has run yet, the registry no longer has it (one main window).
    deps.windows.remove(window);
  }
  // The main window first (menus fall back on it), the one in front last.
  const order = [...plans].sort(
    (a, b) =>
      Number(a.front) - Number(b.front) || Number(b.kind === 'main') - Number(a.kind === 'main'),
  );
  for (const plan of order) {
    try {
      // The main window's place, pin and state come from window-state.json, saved above.
      const window =
        plan.kind === 'main'
          ? deps.createMainWindow(plan.path)
          : deps.createNoteWindow(plan.path, null, plan);
      if (plan.front) {
        window.once('ready-to-show', () => {
          if (!window.isDestroyed()) window.focus();
        });
      }
    } catch (error) {
      deps.log(`could not reopen a ${plan.kind ?? 'closed'} window: ${String(error)}`);
    }
  }
}

export function createTitleBarController(deps: TitleBarControllerDeps): TitleBarController {
  return {
    /**
     * Settings → Appearance → Compact title bar (A724). Electron cannot restyle an open window, so
     * this asks first, then holds input, has every main and note window store its notes, and
     * reopens them all. A window that could not store everything stops it: nothing changes, and a
     * dialog says so. Answers whether it is on now, and whether the windows reopen.
     */
    async setCompactTitleBar(
      from: BrowserWindow,
      compact: boolean,
    ): Promise<{ compact: boolean; reopened: boolean }> {
      const current = deps.state.preferences.compactTitleBar !== false;
      const unchanged = { compact: current, reopened: false };
      if (compact === current || deps.state.reopening) return unchanged;
      const { response } = await deps.showMessageBox(from, {
        type: 'question',
        message: compact ? 'Use the Compact Title Bar?' : 'Use the Standard Title Bar?',
        detail:
          'Penmoss closes its windows and opens them again to change the title bar. Your notes are saved first.',
        buttons: ['Reopen Windows', 'Cancel'],
        defaultId: 0,
        cancelId: 1,
      });
      if (response !== 0 || deps.state.reopening || deps.state.quitting) return unchanged;
      deps.state.reopening = true;
      const open = deps.windows.all().filter((window) => !window.isDestroyed());
      // Nothing typed after the save may be lost: input waits until the windows are gone.
      const release = holdInput(deps.state, open);
      const refuse = async (detail: string) => {
        release();
        deps.state.reopening = false;
        if (!from.isDestroyed()) {
          await deps.showMessageBox(from, {
            type: 'warning',
            message: 'The Title Bar Was Not Changed',
            detail,
            buttons: ['OK'],
          });
        }
        return unchanged;
      };
      const stored = await Promise.all(open.map((window) => deps.storeNow(window)));
      // Quitting while the windows stored their notes (the quit's store answers the same waits):
      // nothing changes, and the quit goes on.
      if (deps.state.quitting) {
        release();
        deps.state.reopening = false;
        return unchanged;
      }
      if (!mayReopen(stored)) {
        return refuse(
          'A window could not save its notes in time, so Penmoss left the windows open. Try again in a moment.',
        );
      }
      const next = { ...deps.state.preferences, compactTitleBar: compact };
      try {
        deps.savePreferences(deps.preferencesFile(), next);
      } catch (error) {
        deps.log(`could not save the title-bar setting: ${String(error)}`);
        return refuse('Penmoss could not save the setting on this Mac.');
      }
      deps.state.preferences = next;
      // Recorded once it is saved and before the windows reopen (PEN-175); nothing when it failed.
      deps.recordSetting('titleBar.compact', compact);
      // After the page has its answer: its window is about to go. Input stays held until then.
      setImmediate(() => {
        try {
          if (!deps.state.quitting) reopenWindows(deps, open);
        } finally {
          release();
          deps.state.reopening = false;
        }
      });
      return { compact, reopened: true };
    },
  };
}
