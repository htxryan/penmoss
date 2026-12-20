import { describe, expect, it } from 'vitest';
import { notebooksRoute } from '../src/notebooks';
import { page, para } from '../src/pages';

const fakeAssets = (files: Record<string, string>): Fetcher =>
  ({
    fetch: (input: RequestInfo | URL) => {
      const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
      const body = files[path];
      return Promise.resolve(
        body !== undefined ? new Response(body) : new Response('Not Found', { status: 404 }),
      );
    },
  }) as unknown as Fetcher;

describe('relay pages and built static assets', () => {
  it('links /relay/app.css and allows self stylesheets in CSP', async () => {
    const res = page(200, 'Notebooks', para('Hello'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toContain(
      "style-src 'self' 'unsafe-inline';",
    );
    const html = await res.text();
    expect(html).toContain('<link rel="stylesheet" href="/relay/app.css">');
  });

  it('serves /notebooks/add/flow.js from assets and handles missing build or asset', async () => {
    const session = { id: 's1', login: 'htxryan', csrf: 'tok' };
    const req = () => new Request('https://mcp.penmoss.test/notebooks/add/flow.js');

    const unbuilt = await notebooksRoute(req(), session, {} as never, 0);
    expect(unbuilt?.status).toBe(503);

    const missing = await notebooksRoute(req(), session, {} as never, 0, fakeAssets({}));
    expect(missing?.status).toBe(404);

    const ok = await notebooksRoute(
      req(),
      session,
      {} as never,
      0,
      fakeAssets({ '/notebooks/add/flow.js': 'console.log("relay-add-root")' }),
    );
    expect(ok?.status).toBe(200);
    expect(ok?.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(ok?.headers.get('cache-control')).toBe('no-store');
    expect(ok?.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await ok?.text()).toContain('relay-add-root');
  });
});
