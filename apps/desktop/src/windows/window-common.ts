/**
 * What the main, note and capture windows share (T29, T45, A712): how a page is asked to store
 * its notes and how long it may take, the window's web preferences, the theme's background,
 * the registry's tracking and storing before a window closes.
 */
import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, nativeTheme, screen, type IpcMainEvent } from 'electron';
import {
  config,
  fullScreens,
  log,
  mac,
  macWindows,
  preferencesFile,
  state,
  storeRequests,
  titleBars,
  windows,
} from '../app-state';
import { createDockMinimize } from '../dock-minimize';
import { sendEvent } from '../ipc';
import { SEND, TITLE_BAR_ARG, VERSION_ARG, WINDOW_ARG } from '../ipc-contract';
import {
  setKeepOnTop,
  titleBarStyle,
  type MacWindowState,
  type StoreResult,
  type TitleBarStyle,
} from '../mac-window';
import type { MenuModel } from '../menu';
import { savePreferences } from '../preferences';
import { analytics, gitNotebooks } from '../services';
import { StoreRequests, storeReply } from '../store-requests';
import { windowBackground } from '../theme';
import type { WindowKind } from '../window-registry';
import { fillsDisplay, isOnDisplay } from '../window-state';
import { watchWindowEvents } from '../window-events';
import { lightsAt, nextZoom, parseZoom, type ZoomChange } from '../zoom';

/** Wired once in `main.ts` so window tracking updates menus without importing `app-menu.ts`. */
let menuUpdater: (menus: readonly MenuModel[]) => void = () => undefined;
let dockMenuUpdater: () => void = () => undefined;

export function setMenuUpdater(
  menuBar: (menus: readonly MenuModel[]) => void,
  dock: () => void,
): void {
  menuUpdater = menuBar;
  dockMenuUpdater = dock;
}

/** Minimizing on a Mac without a Dock item (dock-minimize.ts). */
const dockMinimize = createDockMinimize({
  file: config.minimizeAddon,
  minimized: (id) => {
    const window = BrowserWindow.fromId(id);
    if (!window || window.isDestroyed()) return;
    windows.minimized(window);
    minimizedChanged();
  },
  log,
});

/** The Window menu and the Dock icon's menu list the windows minimized out of sight. */
function minimizedChanged(): void {
  dockMenuUpdater();
  const front = BrowserWindow.getFocusedWindow();
  const menus = front && windows.isOpen(front) ? windows.menusOf(front) : menusWithNoneInFront();
  if (menus) menuUpdater(menus);
}

/** Shows a main or note window and brings it to the front, minimized or not. */
export function bringBack(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

export function windowState(window: BrowserWindow): MacWindowState {
  return {
    keepOnTop: window.isAlwaysOnTop(),
    fullScreen: fullScreens.get(window) ?? window.isFullScreen(),
    zoom: zoom(),
  };
}

/** Tells a window's page its state: the pin button, the menu's tick and the title bar follow. */
function sendWindowState(window: BrowserWindow): void {
  if (!window.isDestroyed()) {
    sendEvent(window.webContents, 'windowStateChanged', windowState(window));
  }
}

/** Full screen hides the lights, and the page the room it left for them (A722). */
function watchWindowState(window: BrowserWindow): void {
  // Its size and place before full screen (A2052): macOS put it back at the size it first opened
  // with, whatever it had been given since.
  let before = window.getBounds();
  const remember = () => {
    if (window.isFullScreen() || fullScreens.get(window)) return;
    const bounds = window.getBounds();
    if (!fillsDisplay(bounds, screen.getDisplayMatching(bounds).bounds)) before = bounds;
  };
  window.on('resize', remember);
  window.on('move', remember);
  window.on('enter-full-screen', () => {
    fullScreens.set(window, true);
    sendWindowState(window);
  });
  window.on('leave-full-screen', () => {
    // Not where no display shows it any more (one unplugged meanwhile).
    const areas = screen.getAllDisplays().map((display) => display.workArea);
    if (isOnDisplay(before, areas)) window.setBounds(before);
    fullScreens.set(window, false);
    sendWindowState(window);
  });
  // macOS and Windows say when something else changed it.
  window.on('always-on-top-changed', () => sendWindowState(window));
}

/** Pins or unpins a main or note window (A720); the main window's pin is saved (A721). */
export function keepOnTop(window: BrowserWindow, on: boolean): MacWindowState {
  setKeepOnTop(window, on);
  if (window === windows.main) state.saveMainState?.();
  sendWindowState(window);
  return windowState(window);
}

/** How large the app is drawn on this Mac (A2056). */
export const zoom = (): number => parseZoom(state.preferences.zoom);

/** View → Actual Size, Zoom In and Zoom Out: every window, now and from the next launch. */
export function changeZoom(change: ZoomChange): void {
  const next = nextZoom(zoom(), change);
  if (next === zoom()) return;
  state.preferences = { ...state.preferences, zoom: next };
  try {
    savePreferences(preferencesFile(), state.preferences);
  } catch (error) {
    log(`could not keep the zoom: ${String(error)}`);
  }
  for (const window of windows.all()) {
    if (window.isDestroyed()) continue;
    window.webContents.setZoomFactor(next);
    if (mac && titleBars.get(window) === 'compact') window.setWindowButtonPosition(lightsAt(next));
    sendWindowState(window);
  }
  zoomedCapture(next);
}

/** Quick Capture's window follows the zoom; wired in `main.ts`, as the menus are. */
let zoomedCapture: (zoom: number) => void = () => undefined;
export function setCaptureZoom(apply: (zoom: number) => void): void {
  zoomedCapture = apply;
}

/**
 * Records `window`'s size and state as `app window` (PEN-174): as it shows, once a resize
 * settles, and as it enters or leaves full screen. Never its place.
 */
export function recordWindowEvents(window: BrowserWindow, kind: WindowKind | 'capture'): void {
  watchWindowEvents(
    window,
    kind,
    (props, sizeClass) => analytics.record('app', 'window', props, sizeClass),
    { active: () => kind === 'capture' || windows.isOpen(window) },
  );
}

/** How long a window may take to store its notes before it closes anyway. */
export const SAVE_BEFORE_CLOSE_MS = 3000;

/**
 * And, with git notebooks on this Mac, for the push the page waits for as it closes (#170 F8:
 * the page's `CLOSING_SYNC_MS`, 10 s, and a little more); a page that answers sooner closes sooner.
 */
const GIT_PUSH_BEFORE_CLOSE_MS = 11_000;

/**
 * Asks a page to store everything now (before it closes, or before the
 * capture window reads the shared replica); resolves when it has, or after
 * SAVE_BEFORE_CLOSE_MS. Says how it went: reopening a window for a new title bar
 * goes ahead only when its page stored everything (A724).
 */
export function storeNow(
  window: BrowserWindow,
  waitMs = SAVE_BEFORE_CLOSE_MS,
  // `close` only as the window closes or the app quits: then the page pushes its git notebooks
  // too (#170 F8); `flush` stores only, starting and stopping no sync (#174 review).
  reason: 'close' | 'flush' = 'flush',
): Promise<StoreResult> {
  return new Promise((resolve) => {
    const contents = window.webContents;
    const finish = (result: StoreResult) => {
      clearTimeout(timer);
      ipcMain.removeListener(SEND.saved.channel, onSaved);
      resolve(result);
    };
    // Only this ask's own reply (#174 delta review): a quick flush's never ends a close.
    const request = storeRequests.make(reason);
    const onSaved = (event: IpcMainEvent, value: unknown) => {
      if (event.sender !== contents) return;
      const reply = storeReply(value);
      if (StoreRequests.answers(request, reply)) finish(reply!.ok ? 'saved' : 'failed');
    };
    const timer = setTimeout(() => finish('timeout'), waitMs);
    ipcMain.on(SEND.saved.channel, onSaved);
    if (contents.isDestroyed() || contents.isCrashed()) finish('gone');
    else sendEvent(contents, 'save', request);
  });
}

/** The style a new main or note window opens with: this Mac's setting (A724). */
export const newTitleBar = (): TitleBarStyle | null =>
  titleBarStyle(macWindows, state.preferences.compactTitleBar);

export function webPreferences(
  kind: WindowKind | 'capture',
  titleBar: TitleBarStyle | null = null,
) {
  return {
    preload: join(__dirname, 'preload.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    spellcheck: true,
    devTools: config.devTools,
    zoomFactor: zoom(),
    additionalArguments: [
      `${WINDOW_ARG}${kind}`,
      `${VERSION_ARG}${app.getVersion()}`,
      // Never the capture window's (A725): it has neither behaviour.
      ...(titleBar && kind !== 'capture' ? [`${TITLE_BAR_ARG}${titleBar}`] : []),
    ],
  };
}

/** The page's theme background (T28): the last theme it sent, or Penmoss before that. */
export const background = () =>
  windowBackground(state.preferences.windowTheme ?? null, nativeTheme.shouldUseDarkColors);

/**
 * The theme's mode for the title bar, menus and dialogs (Light or Dark as chosen,
 * or macOS's own for System); `updated` then paints the windows.
 */
export function applyMode(): void {
  const source = state.preferences.windowTheme?.mode ?? 'system';
  if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
}

/** Paints every window in the theme's background again (a new theme, or macOS's appearance). */
export function applyBackground(): void {
  const colour = background();
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.setBackgroundColor(colour);
  }
}

/**
 * Puts a main or note window in the registry (A712): in front, it gets the menu bar with its
 * own page's menus; closed, it leaves.
 */
export function track(
  window: BrowserWindow,
  kind: WindowKind,
  titleBar: TitleBarStyle | null,
): void {
  windows.add(window, kind);
  titleBars.set(window, titleBar);
  log(`${kind} window opened (${windows.all().length} open)`);
  if (macWindows) watchWindowState(window);
  recordWindowEvents(window, kind);
  window.on('focus', () => {
    windows.focused(window);
    const menus = windows.menusOf(window);
    if (menus) menuUpdater(menus);
  });
  // The Dock icon brings back the window minimized last (PEN-67).
  window.on('minimize', () => windows.minimized(window));
  window.on('restore', () => windows.restored(window));
  dockMinimize.watch(window);
  window.on('show', () => {
    const listed = windows.isAmongMinimized(window);
    windows.restored(window);
    if (listed) minimizedChanged();
  });
  window.on('page-title-updated', () => {
    // Once the window has its new title.
    if (windows.isAmongMinimized(window)) setImmediate(minimizedChanged);
  });
  window.on('closed', () => {
    windows.remove(window);
    dockMenuUpdater();
    menusAfterClose();
  });
}

/**
 * No window came to the front (the last one closed, or the rest are minimized): the menu bar
 * leaves the closed window's menus, with what it greyed out, for the window menu commands now
 * go to, else the main window's last.
 */
function menusAfterClose(): void {
  setImmediate(() => {
    const front = BrowserWindow.getFocusedWindow();
    if (front && windows.isOpen(front)) return;
    const menus = menusWithNoneInFront();
    if (menus) menuUpdater(menus);
  });
}

function menusWithNoneInFront(): readonly MenuModel[] | null {
  const next = windows.active;
  return (next && windows.menusOf(next)) ?? state.mainMenus;
}

/** How long a closing window may take: longer while this Mac has git notebooks to push. */
async function closingWait(): Promise<number> {
  const any = await gitNotebooks.list().then(
    (list) => list.length > 0,
    () => false,
  );
  return any ? SAVE_BEFORE_CLOSE_MS + GIT_PUSH_BEFORE_CLOSE_MS : SAVE_BEFORE_CLOSE_MS;
}

/** How a main or note window starts closing (`storeBeforeClose`), for the quit to start them all. */
const closers = new WeakMap<BrowserWindow, () => Promise<void>>();

/**
 * Takes a closing window off the screen at once (A1577). Its page lives on, out of sight, to
 * store its notes and push, at full speed: hidden, Chromium would slow its timers. A window in
 * full screen goes clear at once and leaves full screen before it hides, so its Space goes too.
 */
function hideForClose(window: BrowserWindow): void {
  if (window.isDestroyed()) return;
  window.webContents.setBackgroundThrottling(false);
  if (window.isFullScreen()) {
    window.setOpacity(0);
    const hide = () => {
      clearTimeout(timer);
      if (!window.isDestroyed()) window.hide();
    };
    const timer = setTimeout(hide, 2000);
    window.once('leave-full-screen', hide);
    window.setFullScreen(false);
    return;
  }
  window.hide();
}

/**
 * The last keystrokes go to IndexedDB before the page is torn down (⌘W, the red button, ⌘Q),
 * and its git notebooks push (A825, A927), with the window already gone from the screen
 * (A1577): it hides at once, its page stores and pushes out of sight, and the window is
 * destroyed once that is done or its time is up. Unsaved text is kept either way: the store
 * comes first, and a push that cannot finish is owed to the next start.
 * `closing` runs once, as the window starts closing, before it hides (the main window saves
 * its size and place then).
 */
export function storeBeforeClose(window: BrowserWindow, closing?: () => void): void {
  let stored = false;
  let run: Promise<void> | null = null;
  let quitAfter = false;
  let continuing = false;
  const start = (): Promise<void> => {
    run ??= (async () => {
      try {
        closing?.();
        windows.closing(window);
        hideForClose(window);
        menusAfterClose();
        await storeNow(window, await closingWait(), 'close');
      } finally {
        // Never hidden for good: whatever happened, the window goes.
        stored = true;
      }
    })();
    return run;
  };
  closers.set(window, start);
  window.on('close', (event) => {
    if (stored) return;
    event.preventDefault();
    // A prevented close also stops the quit it was part of: carry on with it once stored.
    quitAfter ||= state.quitting;
    if (continuing) return;
    continuing = true;
    void start().then(() => {
      if (window.isDestroyed()) return;
      if (quitAfter && !state.updating) app.quit();
      else window.close();
    });
  });
}

/**
 * The quit (⌘Q, the Dock's Quit, an update's restart) takes every main and note window off the
 * screen at once, and each stores and pushes side by side (A1577): the windows' own closes,
 * which macOS makes one after another, then only wait for them. The app hides too, so the Mac
 * goes back to the app before it while the last push runs.
 */
export function startQuitting(): void {
  for (const window of windows.all()) {
    if (!window.isDestroyed()) void closers.get(window)?.();
  }
  if (mac) app.hide();
}
