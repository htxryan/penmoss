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
 * scale of 1, cut at `CLIP_LIMITS.screenshotHeight`.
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
import { ClipGuard, readAtMost, reasonOfError } from './clip-guard';

const PARTITION = 'penmoss-clip';
/** Pictures larger than this are refused here; the store's own limit may be lower. */
const PICTURE_BYTES = 20 * 1024 * 1024;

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

async function get(
  address: string,
  accept: string,
  limit: number,
  ms: number,
): Promise<
  { ok: true; url: string; contentType: string | null; bytes: Uint8Array | null } | ClipRefusal
> {
  if (!net.isOnline()) return refusal('offline');
  const since = Date.now();
  const signal = AbortSignal.timeout(ms);
  let url = address;
  try {
    // Redirects are followed here, each new address checked before it is asked for.
    for (let hop = 0; ; hop++) {
      const early = await guard.check(url);
      if (early) return refusal(early);
      const response = await clips().fetch(url, {
        headers: { accept },
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'manual',
        signal,
      });
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        void response.body?.cancel();
        if (hop >= CLIP_LIMITS.redirects) return refusal('redirects');
        url = new URL(location, url).href;
        continue;
      }
      if (!response.ok) {
        void response.body?.cancel();
        return refusal('status', response.status);
      }
      return {
        ok: true,
        url,
        contentType: response.headers.get('content-type'),
        bytes: await readAtMost(response.body, limit),
      };
    }
  } catch (error) {
    return failure(error, since, signal);
  }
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
  const window = new BrowserWindow({
    show: false,
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      session: ses,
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
  try {
    await Promise.race([
      contents.loadURL(address),
      new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new Error('timeout'))),
      ),
    ]);
    if (status >= 400) return refusal('status', status);
    // Lazy pictures load as they come into view: down the page and back, then a moment.
    await contents.executeJavaScript(
      `(async () => { const step = innerHeight; for (let y = 0; y < Math.min(document.documentElement.scrollHeight, ${CLIP_LIMITS.screenshotHeight}); y += step) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } scrollTo(0, 0); await new Promise((r) => setTimeout(r, 400)); })()`,
      false,
    );
    const html = want.html
      ? String(await contents.executeJavaScript('document.documentElement.outerHTML', false)).slice(
          0,
          CLIP_LIMITS.pageBytes,
        )
      : null;
    const shot = want.screenshot ? await screenshot(contents) : null;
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

/** The whole page, 1280 px wide at a scale of 1, as a JPEG; null when Chromium can't draw it. */
async function screenshot(
  contents: WebContents,
): Promise<{ readonly bytes: Uint8Array; readonly cut: boolean } | null> {
  const tools = contents.debugger;
  try {
    tools.attach('1.3');
    await tools.sendCommand('Emulation.setDeviceMetricsOverride', {
      width: SCREEN_WIDTH,
      height: SCREEN_HEIGHT,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const metrics = (await tools.sendCommand('Page.getLayoutMetrics')) as {
      cssContentSize?: { height: number };
      contentSize: { height: number };
    };
    const tall = Math.ceil((metrics.cssContentSize ?? metrics.contentSize).height);
    const height = Math.max(1, Math.min(tall, CLIP_LIMITS.screenshotHeight));
    const shot = (await tools.sendCommand('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 80,
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: SCREEN_WIDTH, height, scale: 1 },
    })) as { data: string };
    return {
      bytes: new Uint8Array(Buffer.from(shot.data, 'base64')),
      cut: tall > CLIP_LIMITS.screenshotHeight,
    };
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
