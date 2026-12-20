import { describe, expect, it, vi } from 'vitest';
import {
  buildAuthorizeUrl,
  detectAnalyticsOs,
  detectExtensionLabel,
  listRelayNotebooks,
  normalizeRelayUrl,
  parseAuthorizeCallback,
  readRelayAuth,
  relayAnalyticsCall,
  relayClipPicture,
  relayGitOp,
  relayWriterCall,
  signInToRelay,
  signOutOfRelay,
  type ExtensionStorageArea,
} from '../src/relay-backend';

function fakeStorage(): ExtensionStorageArea {
  const store = new Map<string, unknown>();
  return {
    get: (keys) => {
      const list: readonly string[] = typeof keys === 'string' ? [keys] : keys;
      const out: Record<string, unknown> = {};
      for (const key of list) {
        if (store.has(key)) out[key] = store.get(key);
      }
      return Promise.resolve(out);
    },
    set: (items) => {
      for (const [k, v] of Object.entries(items)) store.set(k, v);
      return Promise.resolve();
    },
    remove: (keys) => {
      const list: readonly string[] = typeof keys === 'string' ? [keys] : keys;
      for (const key of list) store.delete(key);
      return Promise.resolve();
    },
  };
}

describe('extension relay backend (PEN-255 T2)', () => {
  it('normalises relay URLs and enforces https except localhost/127.0.0.1', () => {
    expect(normalizeRelayUrl('mcp.penmoss.app/')).toEqual({
      ok: true,
      url: 'https://mcp.penmoss.app',
    });
    expect(normalizeRelayUrl('http://127.0.0.1:8787/')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:8787',
    });
    expect(normalizeRelayUrl('http://mcp.penmoss.app').ok).toBe(false);
    expect(normalizeRelayUrl('   ').ok).toBe(false);
  });

  it('detects browser + OS labels and analytics OS', () => {
    expect(
      detectExtensionLabel(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0',
      ),
    ).toBe('Edge on Mac');
    expect(
      detectExtensionLabel(
        'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0',
      ),
    ).toBe('Firefox on Linux');
    expect(detectAnalyticsOs('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('macos');
    expect(detectAnalyticsOs('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows');
  });

  it('builds /app/extension/authorize URL and verifies callback state and token', () => {
    const url = buildAuthorizeUrl({
      relayUrl: 'https://mcp.penmoss.app',
      extensionId: 'nlambbpobghbnplpogbgcijdjpjdiieb',
      origin: 'chrome-extension://nlambbpobghbnplpogbgcijdjpjdiieb',
      redirectUri: 'https://nlambbpobghbnplpogbgcijdjpjdiieb.chromiumapp.org/callback',
      state: 'abc123456789',
      label: 'Chrome on macOS',
      browserId: 'a'.repeat(32),
    });
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/app/extension/authorize');
    expect(parsed.searchParams.get('extension_id')).toBe('nlambbpobghbnplpogbgcijdjpjdiieb');

    const token = 'f'.repeat(48);
    expect(
      parseAuthorizeCallback(
        `https://nlambbpobghbnplpogbgcijdjpjdiieb.chromiumapp.org/callback#token=${token}&state=abc123456789&login=htxryan&id=tok1`,
        'abc123456789',
      ),
    ).toEqual({ ok: true, token, login: 'htxryan', tokenId: 'tok1' });

    expect(
      parseAuthorizeCallback(
        `https://nlambbpobghbnplpogbgcijdjpjdiieb.chromiumapp.org/callback#token=${token}&state=wrong&login=htxryan`,
        'abc123456789',
      ).ok,
    ).toBe(false);
  });

  it('signs in through identity.launchWebAuthFlow, lists notebooks, and signs out', async () => {
    const storage = fakeStorage();
    const token = '1'.repeat(48);
    const identity = {
      getRedirectURL: (path = '') =>
        `https://nlambbpobghbnplpogbgcijdjpjdiieb.chromiumapp.org/${path}`,
      launchWebAuthFlow: vi.fn(({ url }: { url: string }) => {
        const state = new URL(url).searchParams.get('state')!;
        return Promise.resolve(
          `https://nlambbpobghbnplpogbgcijdjpjdiieb.chromiumapp.org/callback#token=${token}&state=${state}&login=htxryan&id=ext1`,
        );
      }),
    };

    const signedIn = await signInToRelay({
      rawUrl: 'mcp.penmoss.app',
      extensionId: 'nlambbpobghbnplpogbgcijdjpjdiieb',
      origin: 'chrome-extension://nlambbpobghbnplpogbgcijdjpjdiieb',
      identity,
      storage,
      label: 'Chrome on macOS',
    });
    expect(signedIn.ok).toBe(true);
    const stored = await readRelayAuth(storage);
    expect(stored).toMatchObject({
      relayUrl: 'https://mcp.penmoss.app',
      token,
      login: 'htxryan',
    });

    const http = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const authHeader = (init?.headers as Record<string, string>)['authorization'];
      expect(authHeader).toBe(`Bearer ${token}`);
      if (u.endsWith('/app/notebooks')) {
        return Promise.resolve(
          Response.json({
            ok: true,
            value: [
              {
                notebookId: '01NB',
                name: 'Personal',
                remote: 'https://github.com/htxryan/notes.git',
                repository: 'htxryan/notes',
                branch: 'main',
                dir: '',
                hasToken: true,
              },
            ],
          }),
        );
      }
      if (u.endsWith('/app/sign-out')) {
        return Promise.resolve(Response.json({ ok: true }));
      }
      return Promise.resolve(new Response('Not Found', { status: 404 }));
    });

    const listed = await listRelayNotebooks(stored!, http);
    expect(listed.signedOut).toBe(false);
    expect(listed.notebooks).toHaveLength(1);
    expect(listed.notebooks[0]?.localId).toBe('htxryan/notes#main:');

    await signOutOfRelay(storage, http);
    expect(await readRelayAuth(storage)).toBeNull();
    expect(http).toHaveBeenCalledWith(
      'https://mcp.penmoss.app/app/sign-out',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('proxies analytics calls with canonical OS names and handles failure cleanly', async () => {
    const auth = {
      relayUrl: 'https://mcp.penmoss.app',
      token: '1'.repeat(48),
      login: 'htxryan',
      browserId: 'a'.repeat(32),
    };
    const seen: Record<string, unknown>[] = [];
    const okHttp = vi.fn((_u: string | URL | Request, init?: RequestInit) => {
      seen.push(
        JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>,
      );
      return Promise.resolve(Response.json({ ok: true, value: { consent: 'yes' } }));
    });
    expect(await relayAnalyticsCall(auth, { op: 'status' }, okHttp)).toEqual({ consent: 'yes' });
    expect(seen[0]).toMatchObject({
      browser: auth.browserId,
      call: { op: 'status' },
    });
    expect(['macos', 'windows', 'linux', 'android', 'other']).toContain(seen[0]?.['os']);

    const errHttp = vi.fn(() => Promise.resolve(new Response('bad', { status: 500 })));
    expect(await relayAnalyticsCall(auth, { op: 'status' }, errHttp)).toBeNull();

    const failHttp = vi.fn(() => Promise.reject(new TypeError('offline')));
    expect(await relayAnalyticsCall(auth, { op: 'status' }, failHttp)).toBeNull();

    expect(parseAuthorizeCallback('not a url', 'abc').ok).toBe(false);
    expect(
      parseAuthorizeCallback(
        'https://nlambbpobghbnplpogbgcijdjpjdiieb.chromiumapp.org/callback#error=denied',
        'abc',
      ).ok,
    ).toBe(false);
    expect(
      parseAuthorizeCallback(
        'https://nlambbpobghbnplpogbgcijdjpjdiieb.chromiumapp.org/callback#state=abc&token=short',
        'abc',
      ).ok,
    ).toBe(false);
  });

  it('proxies git ops, writer calls, and clip pictures with error handling', async () => {
    const auth = {
      relayUrl: 'https://mcp.penmoss.app',
      token: '1'.repeat(48),
      login: 'htxryan',
      browserId: 'a'.repeat(32),
    };

    const gitOk = vi.fn(() =>
      Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { status: 200 })),
    );
    expect(await relayGitOp(auth, 'owner/repo#main:', new Uint8Array([9]), gitOk)).toEqual({
      status: 200,
      bytes: new Uint8Array([1, 2, 3]),
    });
    const gitFail = vi.fn(() => Promise.reject(new TypeError('offline')));
    expect(await relayGitOp(auth, 'owner/repo#main:', new Uint8Array([9]), gitFail)).toBeNull();

    const writerOk = vi.fn(() => Promise.resolve(Response.json({ ok: true, value: { id: 'n1' } })));
    expect(await relayWriterCall(auth, 'nb1', { op: 'create' }, writerOk)).toEqual({
      ok: true,
      value: { id: 'n1' },
    });
    const writerFail = vi.fn(() => Promise.reject(new TypeError('offline')));
    expect(await relayWriterCall(auth, 'nb1', { op: 'create' }, writerFail)).toMatchObject({
      ok: false,
      error: { code: 'network' },
    });

    const picOk = vi.fn(() =>
      Promise.resolve(
        new Response(new Uint8Array([7, 8]), {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        }),
      ),
    );
    expect(await relayClipPicture(auth, 'https://example.com/a.png', picOk)).toEqual({
      ok: true,
      bytes: new Uint8Array([7, 8]),
    });

    const picRejected = vi.fn(() =>
      Promise.resolve(Response.json({ reason: 'too-large', status: 413 }, { status: 413 })),
    );
    expect(await relayClipPicture(auth, 'https://example.com/b.png', picRejected)).toEqual({
      ok: false,
      reason: 'too-large',
      status: 413,
    });

    const picBadBody = vi.fn(() => Promise.resolve(new Response('bad', { status: 502 })));
    expect(await relayClipPicture(auth, 'https://example.com/c.png', picBadBody)).toEqual({
      ok: false,
      reason: 'network',
    });

    const picFail = vi.fn(() => Promise.reject(new TypeError('offline')));
    expect(await relayClipPicture(auth, 'https://example.com/d.png', picFail)).toEqual({
      ok: false,
      reason: 'network',
    });

    const unauthorized = vi.fn(() => Promise.resolve(new Response('unauth', { status: 401 })));
    expect(await listRelayNotebooks(auth, unauthorized)).toEqual({
      notebooks: [],
      signedOut: true,
    });
    const serverErr = vi.fn(() => Promise.resolve(new Response('err', { status: 500 })));
    expect(await listRelayNotebooks(auth, serverErr)).toEqual({
      notebooks: [],
      signedOut: false,
    });
    const netErr = vi.fn(() => Promise.reject(new TypeError('offline')));
    expect(await listRelayNotebooks(auth, netErr)).toEqual({
      notebooks: [],
      signedOut: false,
    });
  });
});
