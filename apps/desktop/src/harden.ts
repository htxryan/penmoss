/** What pages may do (A224): navigate only within the app, open note windows, nothing else. */
import { BrowserWindow, shell, type WebContents } from 'electron';
import { windows } from './app-state';
import { isClipContents } from './clip';
import { isFrameUrl } from './frames';
import { isAppUrl, openedLink } from './security';
import { noteWindowPath, NoteWindowGate } from './window-registry';
import { showCapture } from './windows/capture-window';
import { openInMain } from './windows/main-window';
import { createNoteWindow } from './windows/note-window';

/** Pages open note windows a few at a time, and at most 20 (A712). */
const noteWindowGate = new NoteWindowGate();

export function harden(contents: WebContents): void {
  if (isClipContents(contents)) {
    hardenClip(contents);
    return;
  }
  const routeOutward = (url: string) => {
    const opened = openedLink(url);
    if (opened?.kind === 'app') openInMain(opened.path);
    else if (opened?.kind === 'capture') showCapture();
    else if (opened?.kind === 'browser') void shell.openExternal(url);
  };
  contents.on('will-navigate', (event) => {
    if (isAppUrl(event.url)) return;
    event.preventDefault();
    routeOutward(event.url);
  });
  contents.on('will-redirect', (event) => {
    if (!isAppUrl(event.url)) event.preventDefault();
  });
  // A frame inside a page shows only the plugin runner or the page's own blob: (an attached
  // PDF), whatever its CSP allows (PEN-296 T3, amends A224).
  contents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !isFrameUrl(event.url)) event.preventDefault();
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  // No WebRTC past a proxy (PEN-296 T5): Penmoss uses none, and a plugin's frame could otherwise
  // reach a host its network grant doesn't name. The runner also takes WebRTC away (seal.ts).
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  contents.setWindowOpenHandler(({ url }) => {
    // A note window (T45, A712): made here, with no opener, cascading from the window that
    // asked. Only an app page may ask.
    const notePath = noteWindowPath(url);
    if (notePath) {
      if (
        isAppUrl(contents.getURL()) &&
        noteWindowGate.allows(windows.notes().length, Date.now())
      ) {
        createNoteWindow(notePath, BrowserWindow.fromWebContents(contents));
      }
      return { action: 'deny' };
    }
    // A note opened "in a new tab", a Penmoss deep/relay link, or a page a note window does not
    // show: the main window. A web link (Open on GitHub): the default browser.
    routeOutward(url);
    return { action: 'deny' };
  });
}

/**
 * A web clip's hidden window (PEN-213): the page it shows may navigate and redirect on the web
 * (the clip session's guard checks every address), but never opens a window, a webview or
 * anything outside the web, and never hands a link to the default browser.
 */
function hardenClip(contents: WebContents): void {
  contents.on('will-navigate', (event) => {
    if (!/^https?:/i.test(event.url)) event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (!/^https?:/i.test(event.url)) event.preventDefault();
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
}
