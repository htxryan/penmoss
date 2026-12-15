import { describe, expect, it, vi } from 'vitest';
import {
  buildAuthorizeUrl,
  detectAnalyticsOs,
  detectExtensionLabel,
  listRelayNotebooks,
  normalizeRelayUrl,
  parseAuthorizeCallback,
  readRelayAuth,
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
    ).toBe('Edge on macOS');
    expect(
      detectExtensionLabel(
        'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0',
      ),
    ).toBe('Firefox on Linux');
    expect(detectAnalyticsOs('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('mac');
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
});
