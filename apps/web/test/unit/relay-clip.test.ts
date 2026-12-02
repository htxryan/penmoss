/**
 * Web clips in the browser app (PEN-213 T4, A1765): the bridge asks the relay for a clip's page,
 * pictures and drawing with the session's call token, reads its bytes and refusals, and offers
 * Save Screenshot only when the relay can draw a page.
 */
import { describe, expect, it } from 'vitest';
import { clipHost } from '../../src/relay/app-bridge';

interface Asked {
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

/** The relay, faked: each path's answer, and what it was asked. */
function relay(answers: Record<string, () => Response>) {
  const asked: Asked[] = [];
  const http = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    asked.push({
      path,
      headers: init?.headers as Record<string, string>,
      body: JSON.parse(typeof init?.body === 'string' ? init.body : 'null') as unknown,
    });
    const answer = answers[path];
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError('Failed to fetch'));
  }) as typeof fetch;
  return { http, asked };
}

const OWN = { 'x-penmoss-csrf': 'token-1' };
const bytes =
  (data: number[], headers: Record<string, string> = {}) =>
  () =>
    new Response(new Uint8Array(data), {
      headers: { 'content-type': 'application/octet-stream', ...headers },
    });

describe('the browser app’s clip host', () => {
  it('fetches the page through the relay, with its address and type', async () => {
    const { http, asked } = relay({
      '/app/clip/page': bytes([60, 104, 49, 62], {
        'x-penmoss-clip-url': encodeURIComponent('https://garden.example/raised-beds'),
        'x-penmoss-clip-type': encodeURIComponent('text/html; charset=utf-8'),
      }),
      '/app/clip/picture': bytes([137, 80]),
    });
    const host = clipHost(http, OWN, false);
    expect(await host.page('https://garden.example/beds')).toEqual({
      ok: true,
      url: 'https://garden.example/raised-beds',
      contentType: 'text/html; charset=utf-8',
      bytes: new Uint8Array([60, 104, 49, 62]),
    });
    expect(await host.picture('https://garden.example/bed.png')).toEqual({
      ok: true,
      bytes: new Uint8Array([137, 80]),
    });
    expect(asked[0]).toEqual({
      path: '/app/clip/page',
      headers: { 'x-penmoss-csrf': 'token-1', 'content-type': 'application/json' },
      body: { url: 'https://garden.example/beds' },
    });
  });

  it('reads the relay’s refusals, and one it can’t reach as the network', async () => {
    const { http } = relay({
      '/app/clip/page': () => Response.json({ ok: false, reason: 'status', status: 404 }),
      '/app/clip/picture': () =>
        Response.json(
          { ok: false, error: { code: 'signed_out', message: 'Sign in again.' } },
          { status: 401 },
        ),
    });
    const host = clipHost(http, OWN, true);
    expect(await host.page('https://garden.example/gone')).toEqual({
      ok: false,
      reason: 'status',
      status: 404,
    });
    expect(await host.picture('https://garden.example/bed.png')).toEqual({
      ok: false,
      reason: 'network',
    });
    expect(
      await host.render!('https://garden.example/', { html: false, screenshot: true }),
    ).toEqual({
      ok: false,
      reason: 'network',
    });
  });

  it('draws the page only where the relay can', async () => {
    expect(clipHost(relay({}).http, OWN, false).render).toBeUndefined();
    const { http, asked } = relay({
      '/app/clip/render': () =>
        Response.json({
          ok: true,
          url: 'https://garden.example/beds',
          html: '<h1>Raised Beds</h1>',
          shot: { jpeg: btoa(String.fromCharCode(0xff, 0xd8, 0xff)), cut: true },
        }),
    });
    const drawn = await clipHost(http, OWN, true).render!('https://garden.example/beds', {
      html: true,
      screenshot: true,
    });
    expect(drawn).toEqual({
      ok: true,
      url: 'https://garden.example/beds',
      html: '<h1>Raised Beds</h1>',
      shot: { bytes: new Uint8Array([0xff, 0xd8, 0xff]), cut: true },
    });
    expect(asked[0]!.body).toEqual({
      url: 'https://garden.example/beds',
      html: true,
      screenshot: true,
    });
  });
});
