/**
 * The whole app at `/app` (PEN-200), in workerd: only for the owner, signed in. Signed out, a
 * visit goes to the sign-in and comes back to where it was; signed in, the page has the app's
 * policy, and its built files are kept for good. `/app/session` gives the page its call token.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contentSecurityPolicy } from '@penmoss/host-api/csp';
import { appFiles, isInstallFile } from '../../src/app-route';
import { call, forgetApp, keepTestApp, signInToPages } from './support';
import { fakeSignIn, ownHeaders, signedIn, type PageSession } from './browser-support';

beforeEach(async () => {
  fakeSignIn();
  await keepTestApp();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The relay's own static assets, as Workers serves them: a path is a file or a 404. */
const assets = (files: Record<string, [string, string]>): Fetcher =>
  ({
    fetch: (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const file = files[url.pathname];
      return Promise.resolve(
        file
          ? new Response(file[1], { headers: { 'content-type': file[0] } })
          : new Response('Not Found', { status: 404 }),
      );
    },
  }) as unknown as Fetcher;

const APP = assets({
  '/app/index.html': ['text/html; charset=utf-8', '<!doctype html><title>Penmoss</title>'],
  '/app/assets/main-abc123.js': ['text/javascript', 'console.log(1)'],
  '/app/favicon.svg': ['image/svg+xml', '<svg/>'],
});

describe('the app at /app', () => {
  it('sends a signed-out visit to the sign-in, and back to where it was', async () => {
    const bare = await call('/app');
    expect(bare.status).toBe(301);
    expect(bare.headers.get('location')).toBe('/app/');

    const away = await call('/app/notes/01JTEST');
    expect(away.status).toBe(302);
    const signIn = away.headers.get('location')!;
    expect(signIn).toBe('/sign-in?next=%2Fapp%2Fnotes%2F01JTEST');
    const back = await signInToPages(signIn);
    expect(back.status).toBe(302);
    expect(back.headers.get('location')).toBe('/app/notes/01JTEST');

    // A file asked for signed out comes back to the app, not to the file; anywhere else, Notebooks.
    const file = await call('/app/assets/main-abc123.js');
    expect(file.headers.get('location')).toBe('/sign-in?next=%2Fapp%2F');
    const elsewhere = await signInToPages('/sign-in?next=https%3A%2F%2Fevil.test%2Fapp%2F');
    expect(elsewhere.headers.get('location')).toBe('/notebooks');
    const climbing = await signInToPages('/sign-in?next=%2Fapp%2F..%2Fsetup');
    expect(climbing.headers.get('location')).toBe('/notebooks');
  });

  it('gives a home screen the manifest and the icon signed out, and nothing else', async () => {
    for (const path of [
      '/app/manifest.webmanifest',
      '/app/apple-touch-icon.png',
      '/app/icons/icon-192.png',
      '/app/icons/maskable-512.png',
    ]) {
      expect(isInstallFile(path), path).toBe(true);
      expect((await call(path)).status, path).not.toBe(302);
    }
    for (const path of ['/app/icons/../index.html', '/app/icons/a.js', '/app/index.html']) {
      expect(isInstallFile(path), path).toBe(false);
    }
    expect((await call('/app/index.html')).status).toBe(302);
  });

  it('says it isn’t set up before the relay has its App', async () => {
    await forgetApp();
    const answer = await call('/app/');
    expect(answer.status).toBe(503);
  });

  it('gives the page who is signed in and its call token, and nothing signed out', async () => {
    const session = await signedIn();
    const answer = await call('/app/session', { headers: { cookie: session.cookie } });
    expect(answer.status).toBe(200);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    const body = await answer.json<{ login: string; csrf: string; relay: string }>();
    expect(body).toMatchObject({ login: 'htxryan', csrf: session.csrf });
    expect(JSON.stringify(body)).not.toContain('ghu_fake');
    expect((await call('/app/session')).status).toBe(401);
    // Its calls take only POST.
    expect((await call('/app/writer', { headers: ownHeaders(session) })).status).toBe(404);
  });
});

describe('a browser’s session', () => {
  const post = (session: PageSession, path: string, body: unknown) =>
    call(path, {
      method: 'POST',
      headers: { ...ownHeaders(session), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('lasts 30 days on the owner’s own computer, renewed by each visit', async () => {
    const session = await signedIn();
    const before = await call('/app/session', { headers: { cookie: session.cookie } });
    expect(await before.json()).toMatchObject({ mode: null });
    const kept = await post(session, '/app/session', { mode: 'kept' });
    expect(kept.status).toBe(200);
    expect(kept.headers.get('set-cookie')).toContain(`Max-Age=${30 * 24 * 60 * 60}`);
    const visit = await call('/app/session', { headers: { cookie: session.cookie } });
    expect(await visit.json()).toMatchObject({ mode: 'kept' });
    expect(visit.headers.get('set-cookie')).toContain(`Max-Age=${30 * 24 * 60 * 60}`);
    expect((await post(session, '/app/session', { mode: 'forever' })).status).toBe(400);
  });

  it('lasts only while the browser is open on a shared one, and a minute after its tab goes', async () => {
    const session = await signedIn();
    const shared = await post(session, '/app/session', { mode: 'shared' });
    expect(shared.headers.get('set-cookie')).not.toContain('Max-Age');
    const away = (token: string) =>
      call('/app/session/away', {
        method: 'POST',
        headers: { cookie: session.cookie, 'sec-fetch-site': 'same-origin' },
        body: token,
      });
    expect((await away('x'.repeat(48))).status).toBe(403);
    expect((await away(session.csrf)).status).toBe(200);
    // Still there for a reload within the minute.
    expect((await call('/app/session', { headers: { cookie: session.cookie } })).status).toBe(200);
  });

  it('ends at Sign Out, which only the page itself can ask', async () => {
    const session = await signedIn();
    const elsewhere = await call('/app/sign-out', {
      method: 'POST',
      headers: { ...ownHeaders(session), 'sec-fetch-site': 'cross-site' },
      body: '{}',
    });
    expect(elsewhere.status).toBe(403);
    const out = await post(session, '/app/sign-out', { browser: 'a1'.repeat(16) });
    expect(out.status).toBe(200);
    expect(out.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await call('/app/session', { headers: { cookie: session.cookie } })).status).toBe(401);
  });
});

describe('the app’s files', () => {
  const get = (path: string, method = 'GET') =>
    appFiles(new Request(`https://mcp.penmoss.test${path}`, { method }), APP, 'htxryan');

  it('serves the page for every path in the app, with the app’s policy', async () => {
    for (const path of ['/app/', '/app/notes/01JTEST', '/app/settings/git-notebooks']) {
      const page = await get(path);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('<title>Penmoss</title>');
      expect(page.headers.get('content-security-policy')).toBe(contentSecurityPolicy());
      expect(page.headers.get('content-security-policy')).toContain("connect-src 'self' blob:");
      expect(page.headers.get('cache-control')).toBe('no-store');
      expect(page.headers.get('x-content-type-options')).toBe('nosniff');
      expect(page.headers.get('referrer-policy')).toBe('no-referrer');
    }
  });

  it('keeps built files for good, and has nothing for a file it lacks', async () => {
    const script = await get('/app/assets/main-abc123.js');
    expect(script.status).toBe(200);
    expect(script.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect((await get('/app/favicon.svg')).headers.get('cache-control')).toBeNull();
    expect((await get('/app/assets/gone.js')).status).toBe(404);
    const head = await get('/app/', 'HEAD');
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });

  it('says so when the relay was built without the app', async () => {
    const answer = await appFiles(
      new Request('https://mcp.penmoss.test/app/'),
      undefined,
      'htxryan',
    );
    expect(answer.status).toBe(503);
    expect(await answer.text()).toContain('The App Isn’t in This Relay');
  });
});

describe('plugin frames (PEN-296 T3)', () => {
  const post = (session: PageSession, path: string, body: unknown) =>
    call(path, {
      method: 'POST',
      headers: { ...ownHeaders(session), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('signs a grant only for the owner’s own page, and serves the runner for it signed out', async () => {
    const asked = { kind: 'plugin', network: ['api.example.com'], frames: true };
    const signedOut = await call('/app/frame-grant', {
      method: 'POST',
      body: JSON.stringify(asked),
    });
    expect(signedOut.status).toBe(401);
    const session = await signedIn();
    const elsewhere = await call('/app/frame-grant', {
      method: 'POST',
      headers: { ...ownHeaders(session), 'sec-fetch-site': 'cross-site' },
      body: JSON.stringify(asked),
    });
    expect(elsewhere.status).toBe(403);
    expect((await post(session, '/app/frame-grant', { kind: 'root' })).status).toBe(400);
    const answer = await post(session, '/app/frame-grant', asked);
    expect(answer.status).toBe(200);
    const { url, token } = await answer.json<{ url: string; token: string }>();
    expect(url).toMatch(/^https?:\/\/[^/]+\/app\/frame\?g=/);
    // A sandboxed frame sends no cookie: the runner is served without one.
    const runner = await call(new URL(url).pathname + new URL(url).search);
    expect(runner.status).toBe(200);
    const csp = runner.headers.get('content-security-policy') ?? '';
    expect(csp).toContain('connect-src blob: data: https://api.example.com');
    expect(csp).toContain('sandbox allow-scripts');
    expect(runner.headers.get('x-frame-options')).toBeNull();
    expect(await runner.text()).toContain(token);
    // A grant changed by hand doesn't verify.
    const forged = new URL(url);
    forged.searchParams.set('g', `${forged.searchParams.get('g')}x`);
    expect((await call(forged.pathname + forged.search)).status).toBe(403);
  });
});
