/** The app's menus (T29, A712): built from the page's own description, sent to the window in front. */
import { app, BrowserWindow, Menu } from 'electron';
import { config, log, state, windows } from './app-state';
import { sendEvent } from './ipc';
import {
  dockMenuTemplate,
  inCapture,
  menuTemplate,
  type MenuModel,
  type MinimizedWindow,
} from './menu';
import { createPrinting } from './printing';
import { ClipboardGate } from './security';
import { analytics } from './services';
import { captureWindow, hideCapture, showCapture } from './windows/capture-window';
import { openInMain } from './windows/main-window';
import { bringBack, changeZoom } from './windows/window-common';

/** The clipboard is written only just after a key press or click, or a menu command (A224). */
export const clipboardGate = new ClipboardGate();

function sendMenuCommand(id: string, accelerator: string | null): void {
  // Not while the windows store and reopen for a new title bar (A724).
  if (state.holdingInput) return;
  // A menu click is a user's choice the page never sees: its copy command may write.
  clipboardGate.menuCommand(Date.now());
  const capture = captureWindow();
  if (capture && BrowserWindow.getFocusedWindow() === capture) {
    const what = inCapture(id);
    if (what === 'undo') capture.webContents.undo();
    else if (what === 'redo') capture.webContents.redo();
    else if (what === 'hide') hideCapture();
    if (what !== 'main') return;
  }
  // To the window in front (A712); with none open, the main window, made again.
  const active = windows.active;
  const window =
    active && !active.isDestroyed() && active !== windows.main ? active : openInMain(null);
  // A minimized note window shows first, as the main window does: ⌘N or Move to Trash
  // never acts where you cannot see it.
  bringBack(window);
  // With the keys in a plugin's frame, Undo and Redo are its fields', not the note's (A2049).
  if (window.webContents.focusedFrame?.parent) {
    if (id === 'editor.undo') return window.webContents.undo();
    if (id === 'editor.redo') return window.webContents.redo();
  }
  const send = () => sendEvent(window.webContents, 'menuCommand', { id, accelerator });
  if (window.webContents.isLoading()) window.webContents.once('did-finish-load', send);
  else send();
}

export const printing = createPrinting({
  askPage: (contents) => sendEvent(contents, 'print', undefined),
  log,
});

/** File → Print…: what the window in front shows (A2054). */
function printWindow(): void {
  const window = BrowserWindow.getFocusedWindow();
  if (!window || window === captureWindow()) return;
  printing.ask(window.webContents);
}

export function setMenus(menus: readonly MenuModel[]): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuTemplate(menus, {
        platform: process.platform,
        appName: app.name,
        devTools: config.devTools,
        // A command's click is recorded by the page, which runs it (source `menu`): not here too.
        onCommand: sendMenuCommand,
        onPrint: printWindow,
        onZoom: changeZoom,
        onShowMain: () => {
          analytics.record('menu', 'window.main', { source: 'menubar' });
          openInMain(null);
        },
        // The main window is Window → Penmoss.
        minimized: minimizedWindows('window.minimized', 'menubar').filter(
          ({ id }) => id !== windows.main?.id,
        ),
      }),
    ),
  );
}

/** The windows minimized out of sight (dock-minimize.ts), for a menu that brings them back. */
function minimizedWindows(
  name: 'window.minimized' | 'dock.window',
  source: 'menubar' | 'context',
): MinimizedWindow[] {
  return windows.hiddenMinimized().map((window) => ({
    id: window.id,
    title: window.getTitle(),
    show: () => {
      analytics.record('menu', name, { source });
      if (!window.isDestroyed()) bringBack(window);
    },
  }));
}

/** The Dock icon's own menu (T30): Quick Capture, after the windows minimized out of sight. */
export function setDockMenu(): void {
  app.dock?.setMenu(
    Menu.buildFromTemplate(
      dockMenuTemplate(minimizedWindows('dock.window', 'context'), () => {
        analytics.record('menu', 'dock.capture', { source: 'context' });
        showCapture();
      }),
    ),
  );
}
