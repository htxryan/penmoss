/**
 * A clip's page drawn by Browser Rendering (PEN-213 T4, A1765), with a stand-in browser: every
 * request the page makes passes the guard first, the HTML and a JPEG cut at the limit come back,
 * and the browser is always closed.
 */
import { describe, expect, it } from 'vitest';
import { CLIP_LIMITS } from '@penmoss/core/clip';
import { ClipGuard } from '@penmoss/core/clip-guard';
import {
  clipRender,
  type RenderBrowser,
  type RenderPage,
  type RenderRequest,
} from '../src/clip-render';

const DNS: Record<string, readonly string[]> = {
  'garden.example': ['93.184.216.34'],
  'tracker.example': ['10.0.0.8'],
};
const guard = () =>
  new ClipGuard((host) =>
    DNS[host] ? Promise.resolve(DNS[host]) : Promise.reject(new Error('ENOTFOUND')),
  );

interface Stand {
  /** What each request the page makes came to: `continue` or `abort`. */
  readonly requests: Record<string, string>;
  closed: boolean;
  shotHeight: number | null;
}

/**
 * A browser whose page, once asked for `address`, makes `loads` requests (each a GET unless
 * named `POST …`), answers `status`, and is `tall` pixels high.
 */
function browser(
  stand: Stand,
  options: {
    readonly loads?: readonly string[];
    readonly status?: number;
    readonly tall?: number;
    readonly redirects?: number;
    readonly hang?: boolean;
  } = {},
): () => Promise<RenderBrowser> {
  let onRequest: ((request: RenderRequest) => void) | null = null;
  const request = (spec: string, navigation: boolean): Promise<string> =>
    new Promise((settled) => {
      const [method, url] = spec.startsWith('POST ') ? ['POST', spec.slice(5)] : ['GET', spec];
      onRequest!({
        url: () => url,
        method: () => method,
        isNavigationRequest: () => navigation,
        redirectChain: () => Array.from({ length: navigation ? (options.redirects ?? 0) : 0 }),
        abort: () => {
          stand.requests[spec] = 'abort';
          settled('abort');
          return Promise.resolve();
        },
        continue: () => {
          stand.requests[spec] = 'continue';
          settled('continue');
          return Promise.resolve();
        },
      });
    });
  let at = '';
  const page: RenderPage = {
    setViewport: (viewport) => {
      expect(viewport).toEqual({ width: 1280, height: 900, deviceScaleFactor: 1 });
      return Promise.resolve();
    },
    setUserAgent: () => Promise.resolve(),
    setRequestInterception: (on) => {
      expect(on).toBe(true);
      return Promise.resolve();
    },
    on: (_event, handler) => {
      onRequest = handler;
    },
    goto: async (url) => {
      if (options.hang) await new Promise(() => undefined);
      if ((await request(url, true)) === 'abort') throw new Error('net::ERR_BLOCKED_BY_CLIENT');
      at = url;
      for (const load of options.loads ?? []) await request(load, false);
      return { status: () => options.status ?? 200 };
    },
    evaluate: (expression) =>
      Promise.resolve(
        expression === 'document.documentElement.scrollHeight' ? (options.tall ?? 2000) : undefined,
      ),
    content: () => Promise.resolve('<html><body><h1>Raised Beds</h1></body></html>'),
    url: () => at,
    screenshot: (shot) => {
      expect(shot.type).toBe('jpeg');
      expect(shot.clip.width).toBe(1280);
      stand.shotHeight = shot.clip.height;
      return Promise.resolve(new Uint8Array([0xff, 0xd8, 0xff]));
    },
  };
  return () =>
    Promise.resolve({
      newPage: () => Promise.resolve(page),
      close: () => {
        stand.closed = true;
        return Promise.resolve();
      },
    });
}

const stand = (): Stand => ({ requests: {}, closed: false, shotHeight: null });

describe('clipRender', () => {
  it('draws the page: its HTML and the whole of it as a JPEG', async () => {
    const s = stand();
    const drawn = await clipRender(browser(s), guard(), 'https://garden.example/beds', {
      html: true,
      screenshot: true,
    });
    expect(drawn).toEqual({
      ok: true,
      url: 'https://garden.example/beds',
      html: '<html><body><h1>Raised Beds</h1></body></html>',
      shot: { bytes: new Uint8Array([0xff, 0xd8, 0xff]), cut: false },
    });
    expect(s.shotHeight).toBe(2000);
    expect(s.closed).toBe(true);
  });

  it('cuts a page taller than the limit, and says so', async () => {
    const s = stand();
    const drawn = await clipRender(
      browser(s, { tall: 40_000 }),
      guard(),
      'https://garden.example/',
      {
        html: false,
        screenshot: true,
      },
    );
    expect(drawn.ok && drawn.shot?.cut).toBe(true);
    expect(drawn.ok && drawn.html).toBeNull();
    expect(s.shotHeight).toBe(CLIP_LIMITS.screenshotHeight);
  });

  it('lets the page reach only public addresses, with GETs and its own data', async () => {
    const s = stand();
    const loads = [
      'https://garden.example/bed.jpg',
      'https://tracker.example/pixel',
      'http://169.254.169.254/latest/meta-data',
      'POST https://garden.example/collect',
      'data:image/png;base64,AAAA',
    ];
    const drawn = await clipRender(browser(s, { loads }), guard(), 'https://garden.example/', {
      html: true,
      screenshot: false,
    });
    expect(drawn.ok).toBe(true);
    expect(s.requests).toEqual({
      'https://garden.example/': 'continue',
      'https://garden.example/bed.jpg': 'continue',
      'https://tracker.example/pixel': 'abort',
      'http://169.254.169.254/latest/meta-data': 'abort',
      'POST https://garden.example/collect': 'abort',
      'data:image/png;base64,AAAA': 'continue',
    });
  });

  it('refuses a private address before any browser starts, and a page past its redirects', async () => {
    let started = false;
    const never = () => {
      started = true;
      return Promise.reject(new Error('started'));
    };
    expect(
      await clipRender(never, guard(), 'https://tracker.example/', {
        html: false,
        screenshot: true,
      }),
    ).toEqual({ ok: false, reason: 'address' });
    expect(started).toBe(false);
    const s = stand();
    const drawn = await clipRender(
      browser(s, { redirects: CLIP_LIMITS.redirects + 1 }),
      guard(),
      'https://garden.example/loop',
      { html: false, screenshot: true },
    );
    expect(drawn).toEqual({ ok: false, reason: 'redirects' });
    expect(s.closed).toBe(true);
  });

  it('answers the site’s error, and gives up at the deadline', async () => {
    const gone = await clipRender(
      browser(stand(), { status: 404 }),
      guard(),
      'https://garden.example/',
      {
        html: false,
        screenshot: true,
      },
    );
    expect(gone).toEqual({ ok: false, reason: 'status', status: 404 });
    const s = stand();
    const slow = await clipRender(
      browser(s, { hang: true }),
      guard(),
      'https://garden.example/',
      { html: false, screenshot: true },
      50,
    );
    expect(slow).toEqual({ ok: false, reason: 'timeout' });
    expect(s.closed).toBe(true);
  });
});
