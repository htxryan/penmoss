/**
 * Browser extension bearer authentication on the relay (PEN-255, A1901), in workerd:
 * - `/app/extension/authorize` issues a bearer token bound to the allowlisted extension ID and
 *   origin after GitHub owner sign-in (both Chrome/Chromium and Firefox).
 * - Unknown extension IDs, wrong redirect URIs, wrong origins and non-owners are refused.
 * - `/app/*` endpoints accept `Authorization: Bearer` with strict per-origin CORS while cookie
 *   callers still require `callIsOwn`.
 * - Tokens last 30 days from last use, appear on Settings → This Browser (`/app/extensions`),
 *   and can be signed out either from the extension or from This Browser (`/app/extensions/revoke`).
 */
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHROME_EXTENSION_ID, FIREFOX_EXTENSION_ID } from '@penmoss/core/extension';
import { decodeWire, encodeWire } from '@penmoss/git-notebook';
import { testNotebook } from '../../../../packages/git-notebook/test/support/notebooks';
import {
  EXTENSION_TOKEN_TTL_S,
  issueExtensionToken,
  readExtensionAuth,
} from '../../src/extension-auth';
import { readBasics } from '../../src/config';
import { call, keepTestApp } from './support';
import { fakeSignIn, NOTEBOOK_KEY, ownHeaders, relayOver, signedIn } from './browser-support';

const CHROME_ORIGIN = `chrome-extension://${CHROME_EXTENSION_ID}`;
const CHROME_REDIRECT = `https://${CHROME_EXTENSION_ID}.chromiumapp.org/callback`;
const FIREFOX_ORIGIN = 'moz-extension://12345678-1234-4123-8123-123456789abc';
const BROWSER_ID = 'b2'.repeat(16);

async function firefoxRedirectFor(id: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(id));
  const hash = [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `https://${hash}.extensions.allizom.org/callback`;
}

async function authorizeExtension(opts: {
  extensionId?: string;
  redirectUri?: string;
  origin?: string;
  state?: string;
  label?: string;
  browser?: string;
}): Promise<{
  readonly token: string;
  readonly state: string;
  readonly login: string;
  readonly id: string;
}> {
  const extensionId = opts.extensionId ?? CHROME_EXTENSION_ID;
  const redirectUri = opts.redirectUri ?? CHROME_REDIRECT;
  const state = opts.state ?? 'state-abc123456789';
  const params = new URLSearchParams({
    extension_id: extensionId,
    redirect_uri: redirectUri,
    state,
    label: opts.label ?? 'Chrome on macOS',
    browser: opts.browser ?? BROWSER_ID,
  });
  if (opts.origin) params.set('origin', opts.origin);

  const consent = await call(`/app/extension/authorize?${params.toString()}`);
  expect(consent.status).toBe(200);
  const html = await consent.text();
  expect(html).toContain('Connect Penmoss Browser Extension to Your Notes?');
  const match = /name="pending" value="([0-9a-f]{48})"/.exec(html);
  expect(match).not.toBeNull();

  const body = new FormData();
  body.set('pending', match![1]!);
  const toGh = await call('/app/extension/authorize', { method: 'POST', body });
  expect(toGh.status).toBe(302);
  const ghUrl = new URL(toGh.headers.get('location')!);
  const ghState = ghUrl.searchParams.get('state')!;
  const stateCookie = toGh.headers.get('set-cookie')!.split(';')[0]!;

  const back = await call(`/callback?code=c&state=${ghState}`, {
    headers: { cookie: stateCookie },
  });
  expect(back.status).toBe(302);
  const loc = new URL(back.headers.get('location')!);
  expect(`${loc.origin}${loc.pathname}`).toBe(redirectUri);
  const hash = new URLSearchParams(loc.hash.slice(1));
  return {
    token: hash.get('token')!,
    state: hash.get('state')!,
    login: hash.get('login')!,
    id: hash.get('id')!,
  };
}

beforeEach(async () => {
  fakeSignIn();
  await keepTestApp();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('browser extension authorization (PEN-255)', () => {
  it('issues a bearer token for the Chrome extension and authenticates /app/* with strict CORS', async () => {
    await relayOver(testNotebook());
    const granted = await authorizeExtension({ label: 'Chrome on macOS' });
    expect(granted.token).toMatch(/^[0-9a-f]{48}$/);
    expect(granted.state).toBe('state-abc123456789');
    expect(granted.login).toBe('htxryan');

    // Preflight for the allowed extension origin succeeds with exact origin.
    const pre = await call('/app/session', {
      method: 'OPTIONS',
      headers: { origin: CHROME_ORIGIN },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe(CHROME_ORIGIN);
    expect(pre.headers.get('access-control-allow-headers')).toContain('authorization');

    // Preflight for an untrusted web origin or unknown extension is refused.
    const badPre = await call('/app/session', {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example' },
    });
    expect(badPre.status).toBe(403);
    expect(badPre.headers.get('access-control-allow-origin')).toBeNull();

    // Authenticated GET /app/session and GET /app/notebooks return strict per-origin CORS.
    const headers = {
      authorization: `Bearer ${granted.token}`,
      origin: CHROME_ORIGIN,
    };
    const session = await call('/app/session', { headers });
    expect(session.status).toBe(200);
    expect(session.headers.get('access-control-allow-origin')).toBe(CHROME_ORIGIN);
    expect(await session.json()).toMatchObject({
      login: 'htxryan',
      mode: 'kept',
      extensionId: CHROME_EXTENSION_ID,
    });

    const notebooks = await call('/app/notebooks', { headers });
    expect(notebooks.status).toBe(200);
    expect(notebooks.headers.get('access-control-allow-origin')).toBe(CHROME_ORIGIN);
    const listed = await notebooks.json<{ ok: boolean; value: { repository: string }[] }>();
    expect(listed.ok).toBe(true);
    expect(listed.value.length).toBeGreaterThan(0);

    // Same token from another origin (or without Origin) is refused.
    const wrongOrigin = await call('/app/session', {
      headers: { authorization: `Bearer ${granted.token}`, origin: 'https://evil.example' },
    });
    expect(wrongOrigin.status).toBe(403);
    expect(wrongOrigin.headers.get('access-control-allow-origin')).toBeNull();

    const noOrigin = await call('/app/session', {
      headers: { authorization: `Bearer ${granted.token}` },
    });
    expect(noOrigin.status).toBe(403);
  });

  it('issues a bearer token bound to a Firefox moz-extension origin', async () => {
    const ffRedirect = await firefoxRedirectFor(FIREFOX_EXTENSION_ID);
    const granted = await authorizeExtension({
      extensionId: FIREFOX_EXTENSION_ID,
      redirectUri: ffRedirect,
      origin: FIREFOX_ORIGIN,
      label: 'Firefox on macOS',
    });
    expect(granted.token).toMatch(/^[0-9a-f]{48}$/);

    const ok = await call('/app/session', {
      headers: { authorization: `Bearer ${granted.token}`, origin: FIREFOX_ORIGIN },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe(FIREFOX_ORIGIN);

    // Another moz-extension UUID cannot reuse this token.
    const otherFf = await call('/app/session', {
      headers: {
        authorization: `Bearer ${granted.token}`,
        origin: 'moz-extension://aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      },
    });
    expect(otherFf.status).toBe(403);
  });

  it('refuses unknown extension IDs, wrong redirect URIs, and invalid Firefox origins', async () => {
    const unknownId = await call(
      `/app/extension/authorize?extension_id=${'a'.repeat(32)}&redirect_uri=https://${'a'.repeat(32)}.chromiumapp.org/cb&state=12345678`,
    );
    expect(unknownId.status).toBe(403);
    expect(await unknownId.text()).toContain('This Extension Can’t Connect');

    const badRedirect = await call(
      `/app/extension/authorize?extension_id=${CHROME_EXTENSION_ID}&redirect_uri=https://evil.example/cb&state=12345678`,
    );
    expect(badRedirect.status).toBe(403);

    const ffRedirect = await firefoxRedirectFor(FIREFOX_EXTENSION_ID);
    const missingOrigin = await call(
      `/app/extension/authorize?extension_id=${encodeURIComponent(FIREFOX_EXTENSION_ID)}&redirect_uri=${encodeURIComponent(ffRedirect)}&state=12345678`,
    );
    expect(missingOrigin.status).toBe(403);
  });

  it('runs git, writer, and analytics calls over Bearer auth while keeping cookie calls own-only', async () => {
    const nb = testNotebook();
    await relayOver(nb);
    const granted = await authorizeExtension({ label: 'Chrome on macOS' });
    const headers = {
      authorization: `Bearer ${granted.token}`,
      origin: CHROME_ORIGIN,
    };

    // Git op works over Bearer auth.
    const gitRes = await call(`/app/git/${encodeURIComponent(NOTEBOOK_KEY)}`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/octet-stream' },
      body: encodeWire({ op: 'fetch', args: [] }),
    });
    expect(gitRes.status).toBe(200);
    expect(gitRes.headers.get('access-control-allow-origin')).toBe(CHROME_ORIGIN);
    const decoded = decodeWire(new Uint8Array(await gitRes.arrayBuffer())) as { ok: boolean };
    expect(decoded.ok).toBe(true);

    // Writer call works over Bearer auth.
    const writerRes = await call('/app/writer', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        notebook: NOTEBOOK_KEY,
        browser: BROWSER_ID,
        call: { action: 'set', secret: 'a'.repeat(64) },
      }),
    });
    expect(writerRes.status).toBe(200);
    expect(writerRes.headers.get('access-control-allow-origin')).toBe(CHROME_ORIGIN);

    // Analytics call works over Bearer auth.
    const analyticsRes = await call('/app/analytics', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        browser: BROWSER_ID,
        os: 'mac',
        call: { op: 'status' },
      }),
    });
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.headers.get('access-control-allow-origin')).toBe(CHROME_ORIGIN);

    // Cookie caller without CSRF is still rejected with 403.
    const session = await signedIn();
    const unowned = await call(`/app/git/${encodeURIComponent(NOTEBOOK_KEY)}`, {
      method: 'POST',
      headers: { cookie: session.cookie, 'content-type': 'application/octet-stream' },
      body: encodeWire({ op: 'head', args: [] }),
    });
    expect(unowned.status).toBe(403);
  });

  it('lists signed-in extensions on This Browser and revokes from either side', async () => {
    const ext1 = await authorizeExtension({ label: 'Chrome on Work Mac' });
    const ext2 = await authorizeExtension({ label: 'Edge on Home Mac' });
    const session = await signedIn();

    // Bearer token cannot list/revoke other extensions.
    const bearerList = await call('/app/extensions', {
      headers: { authorization: `Bearer ${ext1.token}`, origin: CHROME_ORIGIN },
    });
    expect(bearerList.status).toBe(401);

    // Cookie session lists both without exposing bearer secrets.
    const listRes = await call('/app/extensions', { headers: { cookie: session.cookie } });
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    expect(listText).not.toContain(ext1.token);
    expect(listText).not.toContain(ext2.token);
    const parsed = JSON.parse(listText) as {
      ok: boolean;
      value: { id: string; label: string }[];
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.value.map((e) => e.label)).toEqual(
      expect.arrayContaining(['Chrome on Work Mac', 'Edge on Home Mac']),
    );

    // Revoke ext1 from Settings → This Browser.
    const revokeRes = await call('/app/extensions/revoke', {
      method: 'POST',
      headers: { ...ownHeaders(session), 'content-type': 'application/json' },
      body: JSON.stringify({ id: ext1.id }),
    });
    expect(revokeRes.status).toBe(200);

    // ext1 is now signed out; ext2 still works.
    expect(
      (
        await call('/app/session', {
          headers: { authorization: `Bearer ${ext1.token}`, origin: CHROME_ORIGIN },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await call('/app/session', {
          headers: { authorization: `Bearer ${ext2.token}`, origin: CHROME_ORIGIN },
        })
      ).status,
    ).toBe(200);

    // ext2 signs itself out via POST /app/sign-out.
    const selfOut = await call('/app/sign-out', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${ext2.token}`,
        origin: CHROME_ORIGIN,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ browser: BROWSER_ID }),
    });
    expect(selfOut.status).toBe(200);
    expect(selfOut.headers.get('access-control-allow-origin')).toBe(CHROME_ORIGIN);
    expect(
      (
        await call('/app/session', {
          headers: { authorization: `Bearer ${ext2.token}`, origin: CHROME_ORIGIN },
        })
      ).status,
    ).toBe(401);
  });

  it('renews tokens on use and expires them 30 days after last use', async () => {
    const basics = readBasics({ OWNER_GITHUB_LOGIN: 'htxryan' });
    if ('problem' in basics) throw new Error(basics.problem);
    const t0 = 1_765_700_000_000;
    const { token } = await issueExtensionToken(
      env.OAUTH_KV,
      {
        extensionId: CHROME_EXTENSION_ID,
        origin: CHROME_ORIGIN,
        login: 'htxryan',
        label: 'Chrome on macOS',
        browser: BROWSER_ID,
      },
      t0,
    );

    const makeReq = () =>
      new Request('https://mcp.penmoss.test/app/session', {
        headers: { authorization: `Bearer ${token}`, origin: CHROME_ORIGIN },
      });

    // 20 days later: still valid and renews lastUsedAt.
    const t20 = t0 + 20 * 24 * 60 * 60 * 1000;
    const renewed = await readExtensionAuth(env.OAUTH_KV, makeReq(), basics, t20);
    expect(renewed.kind).toBe('extension');
    if (renewed.kind === 'extension') expect(renewed.record.lastUsedAt).toBe(t20);

    // 20 days after renewal (40 days after t0): still valid because it rolled!
    const t40 = t20 + 20 * 24 * 60 * 60 * 1000;
    const stillValid = await readExtensionAuth(env.OAUTH_KV, makeReq(), basics, t40);
    expect(stillValid.kind).toBe('extension');

    // 31 days after t40 with no activity: expired!
    const tExpired = t40 + (EXTENSION_TOKEN_TTL_S + 3600) * 1000;
    const expired = await readExtensionAuth(env.OAUTH_KV, makeReq(), basics, tExpired);
    expect(expired.kind).toBe('invalid');
    if (expired.kind === 'invalid') expect(expired.status).toBe(401);
  });
});
