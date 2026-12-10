/**
 * preview_page (PEN-335): the Mac app's binary, as `penmoss mcp`, runs a page out of sight and
 * tells the agent what happened. The page loads in an offscreen window (never shown on screen,
 * nor in the Dock) with its own throwaway session: its files are served from memory under
 * `penmoss-preview://page/`, and nothing else is fetched. An address outside the page is refused
 * and listed, since a page's network access is Ryan's to grant in the app (Page Permissions).
 * Its uncaught errors and console.error lines come back with a screenshot.
 */
import { BrowserWindow, app, protocol, session } from 'electron';
import type { ItemPreviewAnswer, ItemPreviewInput } from '@penmoss/git-notebook/local';

const SCHEME = 'penmoss-preview';
const ORIGIN = `${SCHEME}://page/`;
/** How long the page may take to load before it is pictured as it is. */
const LOAD_LIMIT_MS = 10_000;
/** Most errors and refused addresses an answer lists. */
const MAX_LISTED = 50;

/** Before the app is ready (cli-mode.ts): the scheme resolves relative paths and runs fetch. */
export function registerPreviewScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
    },
  ]);
}

const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  wasm: 'application/wasm',
};

const typeOf = (path: string) =>
  TYPES[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';

/** The page's entry: page.json's `entry`, else index.html (as Pages opens it). */
export function previewEntry(files: Readonly<Record<string, string>>): string {
  try {
    const entry = (JSON.parse(files['page.json'] ?? '{}') as { entry?: unknown }).entry;
    if (typeof entry === 'string' && entry.trim() !== '') return entry.trim();
  } catch {
    // A page.json that isn't JSON: its entry is the usual one (check_page says why).
  }
  return 'index.html';
}

/** Whether a request stays inside the page (its files, data: and blob: URLs). */
export const insidePage = (url: string): boolean =>
  url.startsWith(ORIGIN) ||
  url.startsWith('data:') ||
  url.startsWith('blob:') ||
  url === 'about:blank';

let previews = 0;

/** Runs the page and reports: its errors, what it asked for outside itself, and a picture. */
export async function previewPage(input: ItemPreviewInput): Promise<ItemPreviewAnswer> {
  await app.whenReady();
  const entry = previewEntry(input.files);
  if (input.files[entry] === undefined) return { error: `its entry, ${entry}, is missing` };
  // In memory only (no `persist:`): nothing it stores outlives the preview.
  const ses = session.fromPartition(`penmoss-preview-${process.pid}-${++previews}`, {
    cache: false,
  });
  const errors: string[] = [];
  const blocked = new Set<string>();
  const say = (text: string) => {
    if (errors.length < MAX_LISTED) errors.push(text.slice(0, 2_000));
  };
  ses.protocol.handle(SCHEME, async (request) => {
    const path = decodeURIComponent(new URL(request.url).pathname.replace(/^\//, ''));
    const text = input.files[path];
    if (text !== undefined) {
      return new Response(text, { headers: { 'content-type': typeOf(path) } });
    }
    const bytes = await input.attachment(path);
    if (bytes)
      return new Response(Buffer.from(bytes), { headers: { 'content-type': typeOf(path) } });
    say(`${path}: not found (404)`);
    return new Response('Not found', { status: 404 });
  });
  ses.webRequest.onBeforeRequest((details, callback) => {
    if (insidePage(details.url)) return callback({});
    if (blocked.size < MAX_LISTED) blocked.add(details.url.slice(0, 500));
    callback({ cancel: true });
  });
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  const window = new BrowserWindow({
    show: false,
    width: input.width,
    height: input.height,
    useContentSize: true,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      offscreen: true,
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
    },
  });
  try {
    const contents = window.webContents;
    contents.setWindowOpenHandler(({ url }) => {
      if (blocked.size < MAX_LISTED) blocked.add(url.slice(0, 500));
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (url.startsWith(ORIGIN)) return;
      event.preventDefault();
      if (blocked.size < MAX_LISTED) blocked.add(url.slice(0, 500));
    });
    contents.on('console-message', (event) => {
      if (event.level !== 'error') return;
      const where = event.sourceId
        ? ` (${event.sourceId.replace(ORIGIN, '')}:${event.lineNumber})`
        : '';
      say(`${event.message}${where}`);
    });
    contents.on('did-fail-load', (_event, code, description, url, mainFrame) => {
      // A refused request fails with ERR_BLOCKED_BY_CLIENT: listed as blocked already.
      if (code !== -20 && mainFrame)
        say(`${url.replace(ORIGIN, '')} failed to load: ${description}`);
    });
    contents.on('render-process-gone', (_event, details) =>
      say(`the page crashed (${details.reason})`),
    );
    const loaded = contents.loadURL(`${ORIGIN}${encodeURI(entry)}`).then(
      () => true,
      () => false,
    );
    const inTime = await Promise.race([
      loaded,
      new Promise<'late'>((resolve) => setTimeout(() => resolve('late'), LOAD_LIMIT_MS)),
    ]);
    if (inTime === 'late') say(`it was still loading after ${LOAD_LIMIT_MS / 1000} s`);
    await new Promise((resolve) => setTimeout(resolve, input.waitMs));
    const image = window.isDestroyed() ? null : await contents.capturePage();
    const png = image && !image.isEmpty() ? new Uint8Array(image.toPNG()) : null;
    return { errors, blocked: [...blocked], png };
  } finally {
    if (!window.isDestroyed()) window.destroy();
    ses.protocol.unhandle(SCHEME);
    void ses.clearStorageData().catch(() => undefined);
  }
}
