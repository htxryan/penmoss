import { encodeWire } from '@penmoss/git-notebook';
import { describe, expect, it, vi } from 'vitest';
import {
  createRelayAppClient,
  RELAY_BROWSER_CADENCE,
  RELAY_SHARED_CADENCE,
  relayNotebookKey,
  relayNotebookToGitInfo,
} from '../src/relay-client';

const SAMPLE_NOTEBOOK = {
  notebookId: 'nb-1',
  name: 'Notes',
  remote: 'https://github.com/ryan/notes.git',
  repository: 'github.com/ryan/notes',
  branch: 'main',
  dir: 'docs',
  hasToken: true,
  syncedAt: 1000,
  problem: null,
} as const;

describe('relayNotebookKey and relayNotebookToGitInfo', () => {
  it('derives the relay placeKey and maps cadence cleanly', () => {
    const key = relayNotebookKey(SAMPLE_NOTEBOOK);
    expect(key).toBe('ryan/notes#main:docs/');
    const info = relayNotebookToGitInfo(SAMPLE_NOTEBOOK, RELAY_SHARED_CADENCE);
    expect(info.localId).toBe(key);
    expect(info.pushDelayS).toBe(RELAY_SHARED_CADENCE.pushDelayS);
    expect(info.pullEveryMin).toBe(RELAY_SHARED_CADENCE.pullEveryMin);
    expect(relayNotebookToGitInfo(SAMPLE_NOTEBOOK).pushDelayS).toBe(
      RELAY_BROWSER_CADENCE.pushDelayS,
    );
  });
});

const urlString = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

describe('createRelayAppClient', () => {
  it('uses Bearer auth for extension calls and cookie + CSRF for browser calls', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const http = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlString(input);
      calls.push({ url, init: init ?? {} });
      if (url.endsWith('/app/notebooks')) {
        return Promise.resolve(Response.json({ ok: true, value: [SAMPLE_NOTEBOOK] }));
      }
      if (url.includes('/app/git/')) {
        return Promise.resolve(
          new Response(encodeWire({ ok: true, value: { head: 'abc' } }), {
            status: 200,
            headers: { 'content-type': 'application/octet-stream' },
          }),
        );
      }
      if (url.endsWith('/app/writer')) {
        return Promise.resolve(Response.json({ ok: true, value: 'secret-1' }));
      }
      if (url.endsWith('/app/analytics')) {
        return Promise.resolve(Response.json({ ok: true, value: { sharing: true } }));
      }
      if (url.endsWith('/app/frame-grant')) {
        return Promise.resolve(Response.json({ url: 'https://relay.example/f', token: 'tok' }));
      }
      if (url.endsWith('/app/extensions')) {
        return Promise.resolve(
          Response.json({
            ok: true,
            value: [
              { id: 'ext-1', extensionId: 'abc', label: 'Chrome', createdAt: 1, lastUsedAt: 2 },
            ],
          }),
        );
      }
      if (url.endsWith('/app/extensions/revoke') || url.endsWith('/app/sign-out')) {
        return Promise.resolve(Response.json({ ok: true }));
      }
      return Promise.resolve(new Response('not found', { status: 404 }));
    });

    const bearer = createRelayAppClient({
      auth: { kind: 'bearer', token: 't123', baseUrl: 'https://relay.example/' },
      fetch: http,
    });
    const listed = await bearer.listNotebooks();
    expect(listed.signedOut).toBe(false);
    expect(listed.notebooks).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://relay.example/app/notebooks');
    expect((calls[0]!.init.headers as Record<string, string>)['authorization']).toBe('Bearer t123');

    const gitRes = await bearer.gitOp('nb-1', 'head', []);
    expect(gitRes).toEqual({ ok: true, value: { head: 'abc' } });

    const writerRes = await bearer.writerCall<string>('nb-1', 'br-1', { action: 'get' });
    expect(writerRes).toEqual({ ok: true, value: 'secret-1' });

    const analyticsRes = await bearer.analyticsCall<{ sharing: boolean }>('br-1', 'macos', {
      op: 'status',
    });
    expect(analyticsRes).toEqual({ ok: true, value: { sharing: true } });

    expect(await bearer.signOut('br-1')).toBe(true);

    const cookie = createRelayAppClient({
      auth: { kind: 'cookie', csrf: 'csrf-tok' },
      fetch: http,
    });
    const grant = await cookie.signFrameGrant({
      plugin: 'mermaid',
      kind: 'block',
      origin: 'https://relay.example',
    } as never);
    expect(grant).toEqual({ url: 'https://relay.example/f', token: 'tok' });
    const grantCall = calls.find((c) => c.url === '/app/frame-grant')!;
    expect(grantCall.init.credentials).toBe('same-origin');
    expect((grantCall.init.headers as Record<string, string>)['x-penmoss-csrf']).toBe('csrf-tok');

    expect(await cookie.listExtensions()).toHaveLength(1);
    expect(await cookie.revokeExtension('ext-1')).toBe(true);
  });

  it('decodes x-penmoss-clip-url and x-penmoss-clip-type headers and validates clip refusals', async () => {
    const http = vi.fn((input: RequestInfo | URL) => {
      const url = urlString(input);
      if (url.endsWith('/app/clip/page')) {
        return Promise.resolve(
          new Response(new Uint8Array([60, 104, 49, 62]), {
            status: 200,
            headers: {
              'content-type': 'application/octet-stream',
              'x-penmoss-clip-url': encodeURIComponent('https://example.com/a?x=1&y=2'),
              'x-penmoss-clip-type': encodeURIComponent('text/html; charset=utf-8'),
            },
          }),
        );
      }
      if (url.endsWith('/app/clip/picture')) {
        return Promise.resolve(Response.json({ reason: 'size', status: 413 }, { status: 413 }));
      }
      if (url.endsWith('/app/clip/render')) {
        return Promise.resolve(
          Response.json({
            ok: true,
            url: 'https://example.com/rendered',
            html: '<p>hi</p>',
            shot: { jpeg: 'AQID', cut: true },
          }),
        );
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });

    const client = createRelayAppClient({
      auth: { kind: 'bearer', token: 'tok', baseUrl: 'https://relay.example' },
      fetch: http,
    });
    const clip = client.clipHost(true);
    expect(await clip.page('https://example.com/start')).toEqual({
      ok: true,
      url: 'https://example.com/a?x=1&y=2',
      contentType: 'text/html; charset=utf-8',
      bytes: new Uint8Array([60, 104, 49, 62]),
    });
    expect(await clip.picture('https://example.com/big.png')).toEqual({
      ok: false,
      reason: 'size',
      status: 413,
    });
    expect(
      await clip.render!('https://example.com/start', { html: true, screenshot: true }),
    ).toEqual({
      ok: true,
      url: 'https://example.com/rendered',
      html: '<p>hi</p>',
      shot: { bytes: new Uint8Array([1, 2, 3]), cut: true },
    });
    expect(client.clipHost(false).render).toBeUndefined();
  });

  it('reads the session, and tells signed out from anything else that is not one', async () => {
    const session = { login: 'octocat', csrf: 'token-1' };
    const answer = (response: () => Promise<Response>) =>
      createRelayAppClient({
        auth: { kind: 'cookie', csrf: '' },
        fetch: response as unknown as typeof fetch,
      }).session();
    expect(await answer(() => Promise.resolve(Response.json(session)))).toEqual({
      status: 'signedIn',
      session,
    });
    expect(await answer(() => Promise.resolve(new Response(null, { status: 401 })))).toEqual({
      status: 'signedOut',
    });
    for (const failing of [
      () => Promise.resolve(new Response(null, { status: 503 })),
      () => Promise.resolve(new Response('not json')),
      () => Promise.reject(new TypeError('no network')),
    ]) {
      expect(await answer(failing)).toEqual({ status: 'offline' });
    }
  });

  it('posts whose computer this is with the call token, and says when it was not kept', async () => {
    const http = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) =>
      Promise.resolve(Response.json({ ok: true })),
    );
    const client = createRelayAppClient({
      auth: { kind: 'cookie', csrf: 'token-1' },
      fetch: http,
    });
    expect(await client.answerMode('shared')).toBe(true);
    const [url, init] = http.mock.calls[0]!;
    expect(urlString(url)).toBe('/app/session');
    expect(init).toMatchObject({ method: 'POST', body: '{"mode":"shared"}' });
    expect(new Headers(init?.headers).get('x-penmoss-csrf')).toBe('token-1');
    http.mockRejectedValueOnce(new TypeError('no network'));
    expect(await client.answerMode('kept')).toBe(false);
  });

  it('reports signedOut on 401 and cancelled when aborted', async () => {
    const http = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (urlString(input).endsWith('/app/notebooks')) {
        return Promise.resolve(new Response(null, { status: 401 }));
      }
      if (init?.signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
      return Promise.reject(new TypeError('offline'));
    });
    const client = createRelayAppClient({
      auth: { kind: 'bearer', token: 'bad', baseUrl: 'https://relay.example' },
      fetch: http,
    });
    expect(await client.listNotebooks()).toEqual({ notebooks: [], signedOut: true });
    const ac = new AbortController();
    ac.abort();
    expect(await client.gitOp('nb-1', 'head', [], ac.signal)).toMatchObject({
      ok: false,
      error: { code: 'cancelled' },
    });
    expect(await client.gitOp('nb-1', 'head', [])).toMatchObject({
      ok: false,
      error: { code: 'network' },
    });
  });
});
