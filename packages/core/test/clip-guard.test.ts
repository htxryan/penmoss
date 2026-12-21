/** Web clips (PEN-213): which addresses the Mac's clip session and the relay's calls may reach. */
import { describe, expect, it } from 'vitest';
import {
  ClipGuard,
  Collected,
  fetchClipHop,
  guardedClipGet,
  readResponseAtMost,
} from '../src/import/clip-guard';

const dns: Record<string, readonly string[]> = {
  'example.com': ['93.184.216.34'],
  'both.example': ['93.184.216.34', '10.0.0.1'],
  'inside.example': ['192.168.1.20'],
  'v6.example': ['2606:2800:220:1:248:1893:25c8:1946'],
  'rebind.example': ['127.0.0.1'],
};
const resolve = (host: string): Promise<readonly string[]> => {
  const found = dns[host];
  return found ? Promise.resolve(found) : Promise.reject(new Error('ENOTFOUND'));
};

describe('ClipGuard', () => {
  it('lets public addresses through, by name or as an address', async () => {
    const guard = new ClipGuard(resolve);
    for (const url of ['https://example.com/a', 'http://v6.example/', 'https://93.184.216.34/']) {
      expect(await guard.check(url), url).toBeNull();
    }
  });

  it('refuses a name with any private address, and this computer', async () => {
    const guard = new ClipGuard(resolve);
    for (const url of [
      'https://both.example/',
      'https://inside.example/',
      'https://rebind.example/',
      'https://localhost:8080/',
      'http://127.0.0.1/',
      'http://169.254.169.254/latest/meta-data',
      'https://[::1]/',
    ]) {
      expect(await guard.check(url), url).toBe('address');
    }
  });

  it('refuses other schemes and names that do not resolve', async () => {
    const guard = new ClipGuard(resolve);
    expect(await guard.check('file:///etc/hosts')).toBe('scheme');
    expect(await guard.check('penmoss://app/')).toBe('scheme');
    expect(await guard.check('not a url')).toBe('scheme');
    expect(await guard.check('https://nowhere.example/')).toBe('network');
  });

  it('remembers a name for a minute', async () => {
    let now = 0;
    let asked = 0;
    const guard = new ClipGuard(
      async (host) => {
        asked++;
        return resolve(host);
      },
      false,
      () => now,
    );
    await guard.check('https://example.com/a');
    await guard.check('https://example.com/b');
    expect(asked).toBe(1);
    now = 61_000;
    await guard.check('https://example.com/c');
    expect(asked).toBe(2);
  });

  it('lets the suite reach its fixture site on this computer when told to', async () => {
    const guard = new ClipGuard(resolve, true);
    expect(await guard.check('http://127.0.0.1:4321/page')).toBeNull();
    expect(await guard.check('http://localhost:4321/page')).toBeNull();
    expect(await guard.check('https://inside.example/')).toBe('address');
  });
});

describe('Collected', () => {
  it('keeps a body up to its limit, and refuses a longer one', () => {
    const body = new Collected(7);
    expect(body.add(new Uint8Array(3).fill(1))).toBe(true);
    expect(body.add(new Uint8Array(4).fill(2))).toBe(true);
    expect([...body.bytes()]).toEqual([1, 1, 1, 2, 2, 2, 2]);
    expect(body.add(new Uint8Array(1))).toBe(false);
    expect(new Collected(7).bytes().byteLength).toBe(0);
  });
});

describe('guardedClipGet and fetchClipHop', () => {
  it('follows public redirects and checks each hop before fetching', async () => {
    const guard = new ClipGuard(resolve);
    const seen: string[] = [];
    const http = ((url: string) => {
      seen.push(url);
      if (url === 'https://example.com/start') {
        return Promise.resolve(
          new Response(null, { status: 302, headers: { location: '/final' } }),
        );
      }
      return Promise.resolve(
        new Response('hello', { status: 200, headers: { 'content-type': 'text/plain' } }),
      );
    }) as typeof fetch;

    const got = await guardedClipGet({
      guard,
      url: 'https://example.com/start',
      limit: 100,
      timeoutMs: 5_000,
      hop: fetchClipHop(http),
    });
    expect(got.ok).toBe(true);
    if (got.ok) {
      expect(got.url).toBe('https://example.com/final');
      expect(got.contentType).toBe('text/plain');
      expect(got.bytes ? new TextDecoder().decode(got.bytes) : null).toBe('hello');
    }
    expect(seen).toEqual(['https://example.com/start', 'https://example.com/final']);
  });

  it('refuses redirects into private addresses and enforces hop limit', async () => {
    const guard = new ClipGuard(resolve);
    const toPrivate = (() =>
      Promise.resolve(
        new Response(null, { status: 302, headers: { location: 'https://inside.example/secret' } }),
      )) as typeof fetch;
    expect(
      await guardedClipGet({
        guard,
        url: 'https://example.com/start',
        limit: 100,
        timeoutMs: 5_000,
        hop: fetchClipHop(toPrivate),
      }),
    ).toEqual({ ok: false, reason: 'address' });

    const loop = ((url: string) =>
      Promise.resolve(
        new Response(null, { status: 302, headers: { location: url } }),
      )) as typeof fetch;
    expect(
      await guardedClipGet({
        guard,
        url: 'https://example.com/loop',
        limit: 100,
        timeoutMs: 5_000,
        hop: fetchClipHop(loop),
      }),
    ).toEqual({ ok: false, reason: 'redirects' });
  });

  it('returns null from readResponseAtMost when body exceeds limit', async () => {
    const small = new Response('abc', { headers: { 'content-length': '3' } });
    const smallBytes = await readResponseAtMost(small, 5);
    expect(smallBytes ? new TextDecoder().decode(smallBytes) : null).toBe('abc');
    const declaredBig = new Response('abcdef', { headers: { 'content-length': '6' } });
    expect(await readResponseAtMost(declaredBig, 5)).toBeNull();
    const streamedBig = new Response('abcdef');
    expect(await readResponseAtMost(streamedBig, 5)).toBeNull();
  });
});
