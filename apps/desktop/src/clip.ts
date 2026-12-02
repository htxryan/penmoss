/**
 * Web clips on the Mac (PEN-213): the page, its pictures, and a full-length screenshot, fetched
 * by main for the capture form (the page's CSP lets it fetch nothing itself).
 *
 * Everything goes through one in-memory session of its own: no cookies or sign-ins from the
 * app or anywhere else, nothing kept on disk, cleared after each clip. Its `webRequest` runs
 * every request through `ClipGuard` (public addresses only, at most 5 redirects), so a page, its
 * redirects and whatever the hidden window loads never reach this Mac or the home network.
 *
 * The screenshot comes from a window that is never shown: sandboxed, no preload (so its page
 * cannot reach IPC, `security.ts` checks the sender's URL too), muted, refusing every permission,
 * download and new window. Chromium's DevTools protocol draws the whole page 1280 px wide at a
 * scale of 1, cut at `CLIP_LIMITS.screenshotHeight`; the window draws offscreen, since one never
 * shown draws nothing.
 */
import { lookup } from 'node:dns/promises';
import {
  CLIP_LIMITS,
  isPageType,
  type ClipPageAnswer,
  type ClipPictureAnswer,
  type ClipReason,
  type ClipRefusal,
  type ClipRenderAnswer,
} from '@penmoss/core/clip';
import { app, BrowserWindow, net, session, type Session, type WebContents } from 'electron';
import { config } from './app-state';
import { ClipGuard, Collected } from '@penmoss/core/clip-guard';
import { reasonOfError } from './clip-guard';

const PARTITION = 'penmoss-clip';
/** Pictures larger than this are refused here; the store's own limit may be lower. */
const PICTURE_BYTES = 20 * 1024 * 1024;
/** How long DevTools may take to draw the page before the window is drawn whole instead. */
const DEVTOOLS_MS = 10_000;

let clipSession: Session | null = null;
const guard = new ClipGuard(
  async (host) => (await lookup(host, { all: true, verbatim: true })).map((each) => each.address),
  config.testClipLocal,
);
/** The last request the guard stopped, and why: a fetch that failed because of it says so. */
let stopped: { readonly at: number; readonly reason: ClipReason } | null = null;

/** Whether `contents` belongs to the clip session (its hidden windows): `harden.ts` asks. */
export function isClipContents(contents: WebContents): boolean {
  return clipSession !== null && contents.session === clipSession;
}

/** The clip session, set up once. */
function clips(): Session {
  if (clipSession) return clipSession;
  const ses = session.fromPartition(PARTITION, { cache: false });
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (event) => event.preventDefault());
  // A browser's own user agent, without Electron's and the app's names in it.
  ses.setUserAgent(app.userAgentFallback.replace(/ (Electron|penmoss|Penmoss)\/\S+/g, ''));
  ses.webRequest.onBeforeRequest((details, callback) => {
    void guard.check(details.url).then((reason) => {
      if (reason) stopped = { at: Date.now(), reason };
      callback({ cancel: reason !== null });
    });
  });
  clipSession = ses;
  return ses;
}

const refusal = (reason: ClipReason, status?: number): ClipRefusal =>
  status === undefined ? { ok: false, reason } : { ok: false, reason, status };

/** Why a fetch started at `since` failed: the guard's reason if it stopped it, else the error's. */
function failure(error: unknown, since: number, signal: AbortSignal): ClipRefusal {
  if (stopped && stopped.at >= since) return refusal(stopped.reason);
  if (signal.aborted) return refusal('timeout');
  return refusal(reasonOfError(error instanceof Error ? `${error.name} ${error.message}` : ''));
}

type Got =
  | { readonly ok: true; url: string; contentType: string | null; bytes: Uint8Array | null }
  | ClipRefusal;

/** One request's answer: where it redirects, or its status, type and bytes (null: too long). */
type Asked =
  | { readonly redirect: string }
  | {
      readonly status: number;
      readonly contentType: string | null;
      readonly bytes: Uint8Array | null;
    };

async function get(address: string, accept: string, limit: number, ms: number): Promise<Got> {
  if (!net.isOnline()) return refusal('offline');
  const since = Date.now();
  const signal = AbortSignal.timeout(ms);
  let url = address;
  try {
    // Redirects are followed here, each new address checked before it is asked for.
    for (let hop = 0; ; hop++) {
      const early = await guard.check(url);
      if (early) return refusal(early);
      const asked = await ask(url, accept, limit, signal);
      if ('redirect' in asked) {
        if (hop >= CLIP_LIMITS.redirects) return refusal('redirects');
        url = new URL(asked.redirect, url).href;
        continue;
      }
      if (asked.status < 200 || asked.status >= 300) return refusal('status', asked.status);
      return { ok: true, url, contentType: asked.contentType, bytes: asked.bytes };
    }
  } catch (error) {
    return failure(error, since, signal);
  }
}

/**
 * Asks for `url` once, through the clip session: a redirect is answered, never followed (`net`'s
 * `fetch` gives a manual redirect no address), so `get` can check where it leads first.
 */
function ask(url: string, accept: string, limit: number, signal: AbortSignal): Promise<Asked> {
  return new Promise((resolve, reject) => {
    const request = net.request({
      url,
      session: clips(),
      redirect: 'manual',
      credentials: 'omit',
      useSessionCookies: false,
      cache: 'no-store',
    });
    request.setHeader('accept', accept);
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', aborted);
      finish();
    };
    const aborted = () => {
      settle(() => reject(new Error('aborted')));
      request.abort();
    };
    if (signal.aborted) return aborted();
    signal.addEventListener('abort', aborted, { once: true });
    request.on('redirect', (_status, _method, redirectUrl) => {
      settle(() => resolve({ redirect: redirectUrl }));
      request.abort();
    });
    request.on('response', (response) => {
      const type = response.headers['content-type'];
      const contentType = (Array.isArray(type) ? type[0] : type) ?? null;
      const status = response.statusCode;
      if (status < 200 || status >= 300) {
        settle(() => resolve({ status, contentType, bytes: null }));
        request.abort();
        return;
      }
      const body = new Collected(limit);
      response.on('data', (chunk: Buffer) => {
        if (body.add(new Uint8Array(chunk))) return;
        settle(() => resolve({ status, contentType, bytes: null }));
        request.abort();
      });
      response.on('end', () => settle(() => resolve({ status, contentType, bytes: body.bytes() })));
      response.on('error', (error: Error) => settle(() => reject(error)));
    });
    request.on('error', (error) => settle(() => reject(error)));
    request.end();
  });
}

/** The page at `address`: its final address, type and bytes. */
export async function clipPage(address: string): Promise<ClipPageAnswer> {
  const got = await get(
    address,
    'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
    CLIP_LIMITS.pageBytes,
    CLIP_LIMITS.pageMs,
  );
  if (!got.ok) return got;
  if (!isPageType(got.contentType)) return refusal('type');
  if (!got.bytes) return refusal('size');
  return { ok: true, url: got.url, contentType: got.contentType, bytes: got.bytes };
}

/** One of the page's pictures. */
export async function clipPicture(address: string): Promise<ClipPictureAnswer> {
  const got = await get(address, 'image/*', PICTURE_BYTES, CLIP_LIMITS.pictureMs);
  if (!got.ok) return got;
  if (!got.bytes) return refusal('size');
  return { ok: true, bytes: got.bytes };
}

const SCREEN_WIDTH = CLIP_LIMITS.screenshotWidth;
const SCREEN_HEIGHT = 900;

/**
 * The page drawn in a hidden window: its HTML once scripts have run (for a page they draw),
 * and a full-length screenshot, each when asked for.
 */
export async function clipRender(
  address: string,
  want: { readonly html: boolean; readonly screenshot: boolean },
): Promise<ClipRenderAnswer> {
  const early = await guard.check(address);
  if (early) return refusal(early);
  if (!net.isOnline()) return refusal('offline');
  const ses = clips();
  // Drawn offscreen: a window never shown draws nothing on its own, so a screenshot of it waits
  // for a frame that never comes.
  const window = new BrowserWindow({
    show: false,
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      session: ses,
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
      spellcheck: false,
      autoplayPolicy: 'document-user-activation-required',
    },
  });
  const contents = window.webContents;
  contents.setAudioMuted(true);
  let status = 200;
  contents.on('did-navigate', (_event, _url, code) => {
    status = code;
  });
  const since = Date.now();
  const signal = AbortSignal.timeout(CLIP_LIMITS.screenshotMs);
  // One deadline for the whole render: loading, scrolling, reading and drawing.
  const deadline = new Promise<never>((_resolve, reject) =>
    signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true }),
  );
  deadline.catch(() => undefined);
  const within = <T>(work: Promise<T>): Promise<T> => Promise.race([work, deadline]);
  try {
    await within(contents.loadURL(address));
    if (status >= 400) return refusal('status', status);
    // Lazy pictures load as they come into view: down the page and back, then a moment.
    await within(
      contents.executeJavaScript(
        `(async () => { const step = innerHeight; for (let y = 0; y < Math.min(document.documentElement.scrollHeight, ${CLIP_LIMITS.screenshotHeight}); y += step) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } scrollTo(0, 0); await new Promise((r) => setTimeout(r, 400)); })()`,
        false,
      ),
    );
    const html = want.html
      ? String(
          await within(contents.executeJavaScript('document.documentElement.outerHTML', false)),
        ).slice(0, CLIP_LIMITS.pageBytes)
      : null;
    const shot = want.screenshot ? await within(screenshot(window)) : null;
    if (want.screenshot && !shot) return refusal('screenshot');
    return { ok: true, url: contents.getURL() || address, html, shot };
  } catch (error) {
    return failure(error, since, signal);
  } finally {
    window.destroy();
    void ses.clearStorageData();
    void ses.clearCache();
  }
}

type Shot = { readonly bytes: Uint8Array; readonly cut: boolean };

/**
 * The whole page, 1280 px wide at a scale of 1, as a JPEG; null when Chromium can't draw it.
 * DevTools draws beyond the viewport; failing that, the offscreen window is made as tall as the
 * page and drawn whole.
 */
async function screenshot(window: BrowserWindow): Promise<Shot | null> {
  const contents = window.webContents;
  const height = await pageHeight(contents);
  if (height === null) return null;
  const tall = Math.min(height, CLIP_LIMITS.screenshotHeight);
  const cut = height > CLIP_LIMITS.screenshotHeight;
  const drawn = await Promise.race([
    devToolsShot(contents, tall),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), DEVTOOLS_MS)),
  ]);
  if (contents.debugger.isAttached()) contents.debugger.detach();
  if (drawn) return { bytes: drawn, cut };
  try {
    window.setContentSize(SCREEN_WIDTH, tall);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const image = await contents.capturePage();
    if (image.isEmpty()) return null;
    return { bytes: new Uint8Array(image.toJPEG(80)), cut };
  } catch {
    return null;
  }
}

/** How tall the page is, in CSS pixels at 1280 px wide. */
async function pageHeight(contents: WebContents): Promise<number | null> {
  try {
    const height = Number(
      await contents.executeJavaScript(
        'Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)',
        false,
      ),
    );
    return Number.isFinite(height) ? Math.max(1, Math.ceil(height)) : null;
  } catch {
    return null;
  }
}

async function devToolsShot(contents: WebContents, height: number): Promise<Uint8Array | null> {
  const tools = contents.debugger;
  try {
    tools.attach('1.3');
    await tools.sendCommand('Emulation.setDeviceMetricsOverride', {
      width: SCREEN_WIDTH,
      height: SCREEN_HEIGHT,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const shot = (await tools.sendCommand('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 80,
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: SCREEN_WIDTH, height, scale: 1 },
    })) as { data: string };
    return new Uint8Array(Buffer.from(shot.data, 'base64'));
  } catch {
    return null;
  } finally {
    if (tools.isAttached()) tools.detach();
  }
}

/** Every window but the clip session's hidden ones (`broadcast.ts`: app events go only to app pages). */
export function appWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter(
    (window) => !window.isDestroyed() && !isClipContents(window.webContents),
  );
}
