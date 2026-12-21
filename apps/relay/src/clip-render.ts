/**
 * A clip's page drawn by Cloudflare's Browser Rendering (PEN-213 T4, A1765), as the Mac draws it
 * in a hidden window: 1280 CSS pixels wide at a scale of 1, its HTML once scripts have run, and a
 * JPEG of the whole page cut at `CLIP_LIMITS.screenshotHeight`. A fresh browser each time, so
 * nothing of one page reaches the next. Every request the page makes is checked by the guard
 * first (GET only, public addresses, at most 5 redirects); one it may not make is aborted.
 *
 * Written against the few calls it makes of `@cloudflare/puppeteer`, so the tests give it a
 * stand-in browser.
 */
import { CLIP_LIMITS, type ClipReason, type ClipRenderAnswer } from '@penmoss/core/clip';
import type { ClipGuard } from '@penmoss/core/clip-guard';
import { bestEffort } from '@penmoss/core/best-effort';

export interface RenderRequest {
  url(): string;
  method(): string;
  isNavigationRequest(): boolean;
  redirectChain(): readonly unknown[];
  abort(errorCode?: string): Promise<void>;
  continue(): Promise<void>;
}

export interface RenderPage {
  setViewport(viewport: {
    width: number;
    height: number;
    deviceScaleFactor: number;
  }): Promise<void>;
  setUserAgent(userAgent: string): Promise<void>;
  setRequestInterception(on: boolean): Promise<void>;
  on(event: 'request', handler: (request: RenderRequest) => void): unknown;
  goto(
    url: string,
    options: { waitUntil: 'networkidle2'; timeout: number },
  ): Promise<{ status(): number } | null>;
  evaluate(expression: string): Promise<unknown>;
  content(): Promise<string>;
  url(): string;
  screenshot(options: {
    type: 'jpeg';
    quality: number;
    clip: { x: number; y: number; width: number; height: number };
    captureBeyondViewport: boolean;
  }): Promise<Uint8Array>;
}

export interface RenderBrowser {
  newPage(): Promise<RenderPage>;
  close(): Promise<void>;
}

/** Starts a browser for one page. */
export type Launch = () => Promise<RenderBrowser>;

const WIDTH = CLIP_LIMITS.screenshotWidth;
const HEIGHT = 900;
/** How long lazy pictures get to load once scrolled past. */
const SETTLE_MS = 400;

/** Down the page a screen at a time and back, so lazy pictures load. A string: nothing bundled. */
const SCROLL = `(async () => {
  const end = Math.min(document.documentElement.scrollHeight, ${CLIP_LIMITS.screenshotHeight});
  for (let y = 0; y < end; y += innerHeight) {
    scrollTo(0, y);
    await new Promise((done) => setTimeout(done, 60));
  }
  scrollTo(0, 0);
})()`;

class Refused extends Error {
  constructor(
    readonly reason: ClipReason,
    readonly status?: number,
  ) {
    super(reason);
  }
}

/** The page at `address`, drawn: its HTML and screenshot, each when asked for. */
export async function clipRender(
  launch: Launch,
  guard: ClipGuard,
  address: string,
  want: { readonly html: boolean; readonly screenshot: boolean },
  ms: number = CLIP_LIMITS.screenshotMs,
): Promise<ClipRenderAnswer> {
  const early = await guard.check(address);
  if (early) return { ok: false, reason: early };
  let browser: RenderBrowser | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Refused('timeout')), ms);
  });
  try {
    return await Promise.race([
      (async (): Promise<ClipRenderAnswer> => {
        browser = await launch();
        return await draw(browser, guard, address, want, ms);
      })(),
      deadline,
    ]);
  } catch (error) {
    if (error instanceof Refused) {
      return error.status === undefined
        ? { ok: false, reason: error.reason }
        : { ok: false, reason: error.reason, status: error.status };
    }
    return { ok: false, reason: want.screenshot ? 'screenshot' : 'network' };
  } finally {
    clearTimeout(timer);
    await bestEffort((browser as RenderBrowser | null)?.close());
  }
}

async function draw(
  browser: RenderBrowser,
  guard: ClipGuard,
  address: string,
  want: { readonly html: boolean; readonly screenshot: boolean },
  ms: number,
): Promise<ClipRenderAnswer> {
  const page = await browser.newPage();
  await page.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 });
  await page.setRequestInterception(true);
  /** Why the guard stopped the page itself, when it did. */
  let stopped: ClipReason | null = null;
  page.on('request', (request) => {
    void bestEffort(
      (async () => {
        const url = request.url();
        // A page's own data: and blob: addresses never leave the browser.
        if (/^(data|blob):/i.test(url)) return request.continue();
        let reason: ClipReason | null =
          request.method() === 'GET' || request.method() === 'HEAD'
            ? await guard.check(url)
            : 'scheme';
        if (!reason && request.redirectChain().length > CLIP_LIMITS.redirects) reason = 'redirects';
        if (!reason) return request.continue();
        if (request.isNavigationRequest()) stopped ??= reason;
        return request.abort('blockedbyclient');
      })(),
    );
  });
  let response: { status(): number } | null;
  try {
    response = await page.goto(address, { waitUntil: 'networkidle2', timeout: ms });
  } catch (error) {
    if (stopped) throw new Refused(stopped);
    throw error;
  }
  if (!response) throw new Refused(stopped ?? 'network');
  if (response.status() >= 400) throw new Refused('status', response.status());
  await page.evaluate(SCROLL);
  await new Promise((done) => setTimeout(done, SETTLE_MS));
  const html = want.html ? await page.content() : null;
  let shot: { bytes: Uint8Array; cut: boolean } | null = null;
  if (want.screenshot) {
    const tall = Math.max(
      1,
      Number(await page.evaluate('document.documentElement.scrollHeight')) || 1,
    );
    const height = Math.min(tall, CLIP_LIMITS.screenshotHeight);
    const bytes = await page.screenshot({
      type: 'jpeg',
      quality: 80,
      clip: { x: 0, y: 0, width: WIDTH, height },
      captureBeyondViewport: true,
    });
    shot = { bytes: new Uint8Array(bytes), cut: tall > CLIP_LIMITS.screenshotHeight };
  }
  return { ok: true, url: page.url(), html, shot };
}
