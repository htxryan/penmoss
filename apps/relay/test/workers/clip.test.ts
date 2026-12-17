/**
 * Web clips in the browser app (PEN-213 T4, A1765), in workerd: the relay fetches a clip's page
 * and pictures for the owner's page alone, with its call token; every name is resolved over
 * HTTPS and each address checked, at each redirect; the limits hold; a session clips at most 60
 * pages an hour. Without Browser Rendering, a screenshot is refused and the page is told so.
 */
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIP_LIMITS } from '@penmoss/core/clip';
import { CLIPS_AN_HOUR } from '../../src/clip';
import { call, keepTestApp } from './support';
import { fakeSignIn, ownHeaders, signedIn, type PageSession } from './browser-support';

/** DNS over HTTPS, faked: each name's addresses. */
const DNS: Record<string, readonly string[]> = {
  'garden.example': ['93.184.216.34'],
  'pictures.example': ['93.184.216.35', '2606:2800:220:1:248:1893:25c8:1946'],
  'inside.example': ['192.168.1.20'],
  'metadata.example': ['169.254.169.254'],
};

/** The sites, faked: each address's answer, by URL. */
let sites: Record<string, () => Response> = {};
const asked: string[] = [];

beforeEach(async () => {
  fakeSignIn();
  await keepTestApp();
  const signIn = vi.mocked(globalThis.fetch).getMockImplementation()!;
  vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    if (url.origin === 'https://cloudflare-dns.com') {
      const name = url.searchParams.get('name')!;
      const type = url.searchParams.get('type') === 'AAAA' ? 28 : 1;
      const found = (DNS[name] ?? []).filter((each) => each.includes(':') === (type === 28));
      return Response.json({
        Status: DNS[name] ? 0 : 3,
        Answer: [{ type: 5, data: `cdn.${name}.` }, ...found.map((data) => ({ type, data }))],
      });
    }
    const site = sites[url.href];
    if (site) {
      asked.push(url.href);
      expect(new Headers(init?.headers).get('cookie')).toBeNull();
      expect(init?.redirect).toBe('manual');
      return site();
    }
    return signIn(input, init);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  sites = {};
  asked.length = 0;
});

const html =
  (body: string, headers: Record<string, string> = {}) =>
  () =>
    new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });

const clip = (
  session: PageSession,
  path: string,
  body: unknown,
  headers: Record<string, string> = ownHeaders(session),
) =>
  call(`/app/clip/${path}`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('the relay’s web clips', () => {
  it('fetches a page for the owner’s page, following redirects, with its address and type', async () => {
    const session = await signedIn();
    sites = {
      'https://garden.example/beds': () =>
        new Response(null, { status: 301, headers: { location: '/raised-beds' } }),
      'https://garden.example/raised-beds': html('<h1>Raised Beds</h1>'),
    };
    const answer = await clip(session, 'page', { url: 'https://garden.example/beds' });
    expect(answer.headers.get('content-type')).toBe('application/octet-stream');
    expect(decodeURIComponent(answer.headers.get('x-penmoss-clip-url')!)).toBe(
      'https://garden.example/raised-beds',
    );
    expect(decodeURIComponent(answer.headers.get('x-penmoss-clip-type')!)).toBe(
      'text/html; charset=utf-8',
    );
    expect(new TextDecoder().decode(await answer.arrayBuffer())).toBe('<h1>Raised Beds</h1>');
  });

  it('answers no one but the owner’s page, with its call token', async () => {
    const session = await signedIn();
    sites = { 'https://garden.example/': html('<p>Hi</p>') };
    const body = { url: 'https://garden.example/' };
    expect(
      (await call('/app/clip/page', { method: 'POST', body: JSON.stringify(body) })).status,
    ).toBe(401);
    const noToken = { cookie: session.cookie, 'sec-fetch-site': 'same-origin' };
    expect((await clip(session, 'page', body, noToken)).status).toBe(403);
    const elsewhere = { ...ownHeaders(session), 'sec-fetch-site': 'cross-site' };
    expect((await clip(session, 'page', body, elsewhere)).status).toBe(403);
    expect((await call('/app/clip/page', { headers: ownHeaders(session) })).status).not.toBe(200);
    expect(asked).toEqual([]);
  });

  it('reaches only public addresses, checked again at each redirect', async () => {
    const session = await signedIn();
    sites = {
      'https://garden.example/away': () =>
        new Response(null, { status: 302, headers: { location: 'https://inside.example/admin' } }),
      'https://inside.example/admin': html('secret'),
    };
    for (const url of [
      'https://inside.example/admin',
      'https://metadata.example/latest',
      'http://127.0.0.1:8080/',
      'http://localhost/',
      'https://[::1]/',
      'https://garden.example/away',
    ]) {
      expect(await (await clip(session, 'page', { url })).json(), url).toEqual({
        ok: false,
        reason: 'address',
      });
    }
    expect(asked).toEqual(['https://garden.example/away']);
    expect(await (await clip(session, 'page', { url: 'file:///etc/passwd' })).json()).toEqual({
      ok: false,
      reason: 'scheme',
    });
    expect(await (await clip(session, 'page', { url: 'https://nowhere.example/' })).json()).toEqual(
      {
        ok: false,
        reason: 'network',
      },
    );
  });

  it('keeps to the limits: redirects, the site’s status, the type and the size', async () => {
    const session = await signedIn();
    sites = {
      'https://garden.example/gone': () => new Response('Not here', { status: 404 }),
      'https://garden.example/file.pdf': () =>
        new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }),
      'https://garden.example/huge': html('x'.repeat(CLIP_LIMITS.pageBytes + 1)),
    };
    for (let hop = 0; hop <= CLIP_LIMITS.redirects; hop++) {
      sites[`https://garden.example/loop/${hop}`] = () =>
        new Response(null, { status: 302, headers: { location: `/loop/${hop + 1}` } });
    }
    const reason = async (url: string) => (await clip(session, 'page', { url })).json();
    expect(await reason('https://garden.example/loop/0')).toEqual({
      ok: false,
      reason: 'redirects',
    });
    expect(await reason('https://garden.example/gone')).toEqual({
      ok: false,
      reason: 'status',
      status: 404,
    });
    expect(await reason('https://garden.example/file.pdf')).toEqual({ ok: false, reason: 'type' });
    expect(await reason('https://garden.example/huge')).toEqual({ ok: false, reason: 'size' });
  });

  it('fetches a page’s pictures while it clips, and at most 60 pages an hour', async () => {
    const session = await signedIn();
    // The hour is the clock's: held still, so a run that crosses one doesn't start a new count.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    sites = {
      'https://pictures.example/bed.png': () => new Response(new Uint8Array([137, 80, 78, 71])),
    };
    const picture = () => clip(session, 'picture', { url: 'https://pictures.example/bed.png' });
    // No page clipped yet: the relay fetches no pictures for it.
    expect(await (await picture()).json()).toEqual({ ok: false, reason: 'busy' });
    for (let page = 0; page < CLIPS_AN_HOUR; page++) {
      sites[`https://garden.example/${page}`] = html(`<p>${page}</p>`);
      expect((await clip(session, 'page', { url: `https://garden.example/${page}` })).ok).toBe(
        true,
      );
    }
    expect([...new Uint8Array(await (await picture()).arrayBuffer())]).toEqual([137, 80, 78, 71]);
    // A page asked for again counts once; a new one, past the hour's clips, is refused.
    expect((await clip(session, 'page', { url: 'https://garden.example/0' })).ok).toBe(true);
    sites['https://garden.example/more'] = html('<p>More</p>');
    expect(
      await (await clip(session, 'page', { url: 'https://garden.example/more' })).json(),
    ).toEqual({ ok: false, reason: 'busy' });
    expect(asked).not.toContain('https://garden.example/more');
    // What was clipped isn't kept, only that it was.
    expect(await env.OAUTH_KV.get(`clips:${session.id}`)).not.toContain('garden');
  });

  it('refuses a screenshot without Browser Rendering, and tells the page so', async () => {
    const session = await signedIn();
    const answer = await clip(session, 'render', {
      url: 'https://garden.example/',
      html: false,
      screenshot: true,
    });
    expect(await answer.json()).toEqual({ ok: false, reason: 'screenshot' });
    const told = await call('/app/session', { headers: ownHeaders(session) });
    expect((await told.json<{ screenshots: boolean }>()).screenshots).toBe(false);
  });
});
