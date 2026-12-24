/**
 * The windows' own IPC (T28–T30, T45–T47, T51): the theme, each window's menus, the clipboard,
 * the capture window, what a page stored, keep on top and the compact title bar, the menu bar
 * icon, what main held for the main window, and the capture hotkey.
 */
import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron';
import type { HotkeyState } from '../capture-hotkey';
import type { HotkeyChangeGate } from '../hotkey';
import { sendEvent, type EventValue, type IpcHandlers } from '../ipc';
import type { EventName } from '../ipc-contract';
import { parseKeepOnTop, type MacWindowState } from '../mac-window';
import type { MainInbox } from '../main-inbox';
import { parseMenus, type MenuModel } from '../menu';
import type { Preferences } from '../preferences';
import type { ClipboardGate } from '../security';
import { parseWindowTheme } from '../theme';
import { parseQuickAccess, type QuickAccessPin } from '../tray';
import { parseStoredIds, type WindowRegistry } from '../window-registry';

export interface WindowIpcDeps {
  readonly state: {
    preferences: Preferences;
    mainMenus: readonly MenuModel[] | null;
  };
  readonly windows: Pick<WindowRegistry<BrowserWindow>, 'main' | 'all' | 'windowOf' | 'setMenus'>;
  readonly mainInbox: Pick<MainInbox, 'take'>;
  readonly themeWriter: { schedule(value: undefined): void };
  readonly clipboardGate: Pick<ClipboardGate, 'allows'>;
  readonly hotkeyGate: Pick<HotkeyChangeGate, 'check'>;
  readonly writeClipboard: (data: unknown) => boolean | Promise<boolean>;
  readonly setMenus: (menus: readonly MenuModel[]) => void;
  readonly applyMode: () => void;
  readonly applyBackground: () => void;
  readonly notifyOthers: <K extends EventName>(
    sender: WebContents,
    name: K,
    ...value: EventValue<K>
  ) => void;
  readonly captureWindow: () => BrowserWindow | null;
  readonly hideCapture: () => void;
  readonly showContextMenu: (contents: WebContents) => void;
  readonly print: (contents: WebContents) => Promise<boolean>;
  /** The main or note window with the Mac's window behaviours that sent this (A725). */
  readonly macWindowOf: (event: IpcMainEvent | IpcMainInvokeEvent) => BrowserWindow | null;
  readonly windowState: (window: BrowserWindow) => MacWindowState;
  readonly keepOnTop: (window: BrowserWindow, on: boolean) => MacWindowState;
  readonly setCompactTitleBar: (
    from: BrowserWindow,
    compact: boolean,
  ) => Promise<{ compact: boolean; reopened: boolean }>;
  readonly setMenuBarIcon: (shown: boolean) => boolean;
  readonly setQuickAccess: (pins: readonly QuickAccessPin[]) => void;
  readonly currentHotkey: () => HotkeyState;
  readonly setHotkey: (input: string) => HotkeyState & { error?: string };
}

export function registerWindowIpc(ipc: IpcHandlers, deps: WindowIpcDeps): void {
  // The theme on screen (T28): kept for the next launch, and painted behind every window.
  ipc.on('themeSet', (_call, value) => {
    const theme = parseWindowTheme(value);
    if (!theme) return;
    const before = deps.state.preferences.windowTheme;
    if (before?.light !== theme.light || before.dark !== theme.dark || before.mode !== theme.mode) {
      deps.state.preferences = { ...deps.state.preferences, windowTheme: theme };
      // Written once edits pause (a dragged colour sends many), and on quit.
      deps.themeWriter.schedule(undefined);
    }
    deps.applyMode();
    deps.applyBackground();
  });
  // Each window sends its own menus; the menu bar shows those of the window in front (A712).
  ipc.on('menuSet', ({ event }, value) => {
    const window = deps.windows.windowOf(event.sender);
    const menus = window ? parseMenus(value) : null;
    if (!window || !menus) return;
    if (window === deps.windows.main) deps.state.mainMenus = menus;
    if (deps.windows.setMenus(window, menus)) deps.setMenus(menus);
  });
  // `gesture`: the preload's `navigator.userActivation.isActive`, which page scripts cannot set.
  ipc.handle('clipboardWrite', ({ gesture }, data) =>
    deps.clipboardGate.allows({ gesture, now: Date.now() }) ? deps.writeClipboard(data) : false,
  );
  ipc.on('contextMenuShow', ({ event }) => deps.showContextMenu(event.sender));
  ipc.handle('print', ({ event }) => deps.print(event.sender));
  ipc.on('captureDone', ({ event }, saved) => {
    if (event.sender !== deps.captureWindow()?.webContents) return;
    deps.hideCapture();
    // The other windows read the capture from IndexedDB now, not on their next write.
    if (saved === true) deps.notifyOthers(event.sender, 'storeChanged');
  });
  // A page stored records (T45, A711): every other window reads them now, offline too.
  ipc.on('stored', ({ event }, ids) => {
    // The main and note windows only: the hidden capture window reads the store again as it
    // shows (showCapture), and reading each write would have it upload them a second time.
    const changed = parseStoredIds(ids);
    for (const window of deps.windows.all()) {
      if (!window.isDestroyed() && window.webContents !== event.sender) {
        sendEvent(window.webContents, 'storeChanged', changed);
      }
    }
  });
  // Keep on top and the compact title bar (T46, T47): a main or note window's own (A720–A724).
  ipc.handle('windowState', ({ event }) => {
    const window = deps.macWindowOf(event);
    return window ? deps.windowState(window) : null;
  });
  ipc.handle('keepOnTop', ({ event }, value) => {
    const window = deps.macWindowOf(event);
    const on = parseKeepOnTop(value);
    if (!window || on === null) return null;
    return deps.keepOnTop(window, on);
  });
  // Only just after a key press or click in the page (the preload's user activation).
  ipc.handle('compactTitleBar', ({ event }, value) => {
    const window = deps.macWindowOf(event);
    if (!window || typeof value !== 'boolean') return null;
    return deps.setCompactTitleBar(window, value);
  });
  // The menu bar icon (T51 item 17, A945): read by Settings → Quick Capture in a main or note window,
  // changed only just after a key press or click there.
  ipc.handle('menuBarIconGet', () => deps.state.preferences.menuBarIcon !== false);
  ipc.handle('menuBarIconSet', (_call, value) =>
    typeof value === 'boolean' ? deps.setMenuBarIcon(value) : null,
  );
  // A command held for the main window while it loaded (A945): its page asks once it listens.
  // Asking says the page listens now: later ones are sent to it straight away.
  ipc.handle('menuCommandPending', ({ event }) => {
    if (!deps.windows.main || event.sender !== deps.windows.main.webContents) return null;
    const item = deps.mainInbox.take(event.sender.id);
    if (!item) return null;
    return item.kind === 'command' ? item.id : { path: item.path };
  });
  // Its Quick Access notes (A946): from the main window's page only, checked.
  ipc.on('quickAccessSet', ({ event }, value) => {
    const pins = deps.macWindowOf(event) === deps.windows.main ? parseQuickAccess(value) : null;
    if (pins) deps.setQuickAccess(pins);
  });
  ipc.handle('captureHotkey', () => deps.currentHotkey());
  // Only Settings → Quick Capture, after a key press or click: from a main or note
  // window's app frame (A712; Settings shows in the main window), never the capture window.
  ipc.handle('captureSetHotkey', ({ event, gesture }, value) => {
    if (typeof value !== 'string' || value.length > 100) return null;
    const refused = deps.hotkeyGate.check({
      url: event.senderFrame?.url ?? '',
      gesture,
      now: Date.now(),
    });
    return refused ? { ...deps.currentHotkey(), error: refused } : deps.setHotkey(value);
  });
}
