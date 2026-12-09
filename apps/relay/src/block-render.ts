/**
 * A block an agent made, drawn on the relay by its plug-in (PEN-296 T5): the plug-in's block
 * editor opened in Cloudflare's Browser Rendering in render mode, as the apps open it in a hidden
 * frame, answering with the picture of the source it was given. A fresh browser each time; the
 * page reaches only the plug-in's own files, served here from a made-up origin, and nothing else
 * (every other request is refused, its CSP allows no other host, and WebRTC is taken away before
 * it runs). No picture in time, or one that isn't of its type: null, and the block keeps the
 * placeholder the apps draw again when the note opens.
 */
import { isPicture, MAX_BLOCK_BYTES } from '@penmoss/plugins/block-picture';
import type { BlockPicture } from '@penmoss/plugins/manifest';

export interface BlockRequest {
  url(): string;
  isNavigationRequest(): boolean;
  abort(errorCode?: string): Promise<void>;
  continue(): Promise<void>;
  respond(response: {
    status: number;
    headers: Record<string, string>;
    body: Uint8Array;
  }): Promise<void>;
}

interface BlockPage {
  setViewport(viewport: {
    width: number;
    height: number;
    deviceScaleFactor: number;
  }): Promise<void>;
  setRequestInterception(on: boolean): Promise<void>;
  evaluateOnNewDocument(script: string): Promise<unknown>;
  on(event: 'request', handler: (request: BlockRequest) => void): unknown;
  goto(url: string, options: { waitUntil: 'load'; timeout: number }): Promise<unknown>;
  evaluate(expression: string): Promise<unknown>;
}

export interface BlockBrowser {
  newPage(): Promise<BlockPage>;
  close(): Promise<void>;
}

export type LaunchBlockBrowser = () => Promise<BlockBrowser>;

/** What to draw: the plug-in's editor and files, the block's source and picture type. */
export interface BlockJob {
  readonly editor: string;
  readonly picture: BlockPicture;
  readonly source: string;
  /** One of the plug-in's files by its path, or null. */
  readonly file: (path: string) => Promise<Uint8Array | null>;
}

/** The plug-in's own made-up origin in the browser: no request leaves it. */
const PLUGIN_ORIGIN = 'https://plugin.penmoss.invalid';
/** How long a drawing may take, as the apps allow (BLOCK_RENDER_MS). */
const BLOCK_RENDER_MS = 20_000;

const CSP = [
  `default-src ${PLUGIN_ORIGIN} data: blob:`,
  `script-src ${PLUGIN_ORIGIN} 'unsafe-inline' 'unsafe-eval' blob:`,
  `style-src ${PLUGIN_ORIGIN} 'unsafe-inline'`,
  `connect-src ${PLUGIN_ORIGIN} data: blob:`,
  "frame-src 'none'",
  "object-src 'none'",
].join('; ');

const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  svg: 'image/svg+xml',
  png: 'image/png',
  webp: 'image/webp',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  wasm: 'application/wasm',
};

const base64 = (bytes: Uint8Array) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
};

/**
 * `window.penmoss` as the editor sees it in render mode, before its code runs: `block.open` gives
 * the source, `block.finish` asks for the picture every half second (as the apps' hosts do), and
 * `block.done` or `block.cancel` answers. WebRTC goes first.
 */
function bridgeScript(source: string, picture: BlockPicture): string {
  const job = JSON.stringify({ source: base64(new TextEncoder().encode(source)), picture });
  return `(() => {
  for (const n of Object.getOwnPropertyNames(window)) if (/^(webkit)?RTC[A-Z]/.test(n)) try { delete window[n]; } catch (e) {}
  const job = ${job};
  const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
  const listeners = {};
  let answer = null;
  Object.defineProperty(window, '__penmossAnswer', { get: () => answer });
  const finish = setInterval(() => { for (const l of listeners['block.finish'] || []) try { l(undefined); } catch (e) {} }, 500);
  const done = (value) => { if (answer === null) { answer = value; clearInterval(finish); } };
  Object.defineProperty(window, 'penmoss', { configurable: false, writable: false, value: {
    version: 1,
    theme: { dark: false },
    call: async (method, params) => {
      if (method === 'block.open') return { source: bytes(job.source), title: '', dark: false, picture: job.picture, saveFile: false, render: true };
      if (method === 'block.done') { done(JSON.stringify({ picture: b64(new Uint8Array(params && params.picture)) })); return null; }
      if (method === 'block.cancel') { done(JSON.stringify({ picture: null })); return null; }
      return null;
    },
    on: (event, listener) => { (listeners[event] = listeners[event] || []).push(listener); return () => {}; },
  } });
})();`;
}

/** Draws one block, or null. */
export async function renderBlock(
  launch: LaunchBlockBrowser,
  job: BlockJob,
  ms: number = BLOCK_RENDER_MS,
): Promise<Uint8Array | null> {
  let browser: BlockBrowser | null = null;
  const deadline = Date.now() + ms;
  try {
    browser = await launch();
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      void (async () => {
        const url = request.url();
        if (/^(data|blob):/i.test(url)) return request.continue();
        if (!url.startsWith(`${PLUGIN_ORIGIN}/`)) return request.abort('blockedbyclient');
        let path: string;
        try {
          path = decodeURIComponent(new URL(url).pathname.slice(1));
        } catch {
          return request.abort('blockedbyclient');
        }
        const bytes = await job.file(path);
        if (!bytes) {
          return request.respond({ status: 404, headers: {}, body: new Uint8Array() });
        }
        const type =
          TYPES[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
        return request.respond({
          status: 200,
          headers: { 'content-type': type, 'content-security-policy': CSP },
          body: bytes,
        });
      })().catch(() => request.abort('failed').catch(() => undefined));
    });
    await page.evaluateOnNewDocument(bridgeScript(job.source, job.picture));
    await page.goto(`${PLUGIN_ORIGIN}/${job.editor.split('/').map(encodeURIComponent).join('/')}`, {
      waitUntil: 'load',
      timeout: Math.max(1, deadline - Date.now()),
    });
    while (Date.now() < deadline) {
      const answer = await page.evaluate('window.__penmossAnswer');
      if (typeof answer === 'string') {
        const said = JSON.parse(answer) as { picture: string | null };
        if (said.picture === null) return null;
        const picture = Uint8Array.from(atob(said.picture), (c) => c.charCodeAt(0));
        return picture.length <= MAX_BLOCK_BYTES && isPicture(picture, job.picture)
          ? picture
          : null;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return null;
  } catch {
    return null;
  } finally {
    await browser?.close().catch(() => undefined);
  }
}
