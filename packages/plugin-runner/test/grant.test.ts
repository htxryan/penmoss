import { describe, expect, it } from 'vitest';
import {
  frameKey,
  frameToken,
  GRANT_TTL_MS,
  newNonce,
  signGrant,
  signRequest,
  validNetworkHost,
  verifyGrant,
  type FrameGrant,
} from '../src/grant';
import { frameCsp, serveRunner } from '../src/serve';

const key = () => frameKey(new Uint8Array(32).fill(7));
const other = () => frameKey(new Uint8Array(32).fill(8));
const NOW = Date.UTC(2026, 11, 8);
const grant = (over: Partial<FrameGrant> = {}): FrameGrant => ({
  v: 1,
  kind: 'page',
  network: ['api.open-meteo.com'],
  frames: false,
  exp: NOW + GRANT_TTL_MS,
  nonce: newNonce(),
  ...over,
});

describe('a frame’s grant', () => {
  it('verifies only with its own signature, key and time', async () => {
    const k = await key();
    const g = grant();
    const { query, token } = await signGrant(k, g);
    expect(await verifyGrant(k, new URLSearchParams(query), NOW)).toEqual(g);
    expect(token).toBe(await frameToken(k, g.nonce));
    expect(await verifyGrant(await other(), new URLSearchParams(query), NOW)).toBeNull();
    expect(await verifyGrant(k, new URLSearchParams(query), g.exp + 1)).toBeNull();
    // Another grant's payload under this signature: refused.
    const wider = await signGrant(await other(), grant({ network: ['evil.example'] }));
    const forged = new URLSearchParams(query);
    forged.set('g', new URLSearchParams(wider.query).get('g')!);
    expect(await verifyGrant(k, forged, NOW)).toBeNull();
    expect(await verifyGrant(k, new URLSearchParams(''), NOW)).toBeNull();
  });

  it('takes only hosts, never a scheme, a path or a wildcard on its own', () => {
    for (const host of [
      'api.example.com',
      '*.example.com',
      'tiles.example.co.uk:8443',
      '*.example.co.uk',
      'my-app.workers.dev',
    ]) {
      expect(validNetworkHost(host)).toBe(true);
    }
    for (const host of [
      '*',
      'https://x.org',
      'x.org/path',
      "x.org 'unsafe-inline'",
      'x.org;script-src *',
      '',
      // Local and Penmoss's own names (A1820).
      'localhost:3000',
      'printer.local',
      'penmoss-frame.invalid',
      'appassets.androidplatform.net',
      'db.internal',
      // A wildcard over a whole public suffix is anyone's site.
      '*.co.uk',
      '*.workers.dev',
      '*.github.io',
    ]) {
      expect(validNetworkHost(host)).toBe(false);
    }
  });

  it('builds its CSP: its own blobs and its granted hosts, nothing else', () => {
    const csp = frameCsp(grant(), 'penmoss-frame://runner');
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain('connect-src blob: data: https://api.open-meteo.com');
    expect(csp).toContain("frame-src 'none'");
    // Forms may submit (a page's own <form> handlers, PEN-297 T6), but never post anywhere.
    expect(csp).toMatch(/sandbox allow-scripts allow-forms$/);
    expect(csp).toContain("form-action 'none'");
    expect(csp).not.toMatch(/allow-(same-origin|top-navigation|popups|modals)/);
    expect(csp).toContain('base-uri penmoss-frame://runner');
    // Only the runner's own path: on the relay its origin is the app's (A1820).
    expect(
      frameCsp(grant({ network: [], frames: true }), 'https://relay.example', '/app/frame'),
    ).toContain('frame-src https://relay.example/app/frame;');
    expect(frameCsp(grant({ network: [] }), 'x')).toContain('connect-src blob: data:;');
  });

  it('is served with its token and CSP, and a bad one runs nothing', async () => {
    const k = await key();
    const g = grant();
    const { query, token } = await signGrant(k, g);
    const ok = await serveRunner(new Request(`penmoss-frame://runner/frame?${query}`), k, NOW);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Content-Security-Policy')).toBe(frameCsp(g, 'penmoss-frame://runner'));
    const html = await ok.text();
    expect(html).toContain(`&quot;token&quot;:&quot;${token}&quot;`);
    expect(html).not.toContain('<!--penmoss-frame-->');
    const bad = await serveRunner(
      new Request(`https://relay.example/frame/runner?${query}x`),
      k,
      NOW,
    );
    expect(bad.status).toBe(403);
    expect(bad.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
    expect(await bad.text()).not.toContain('<script');
  });

  it('lets only a plugin’s own UI load from its folder on the app’s origin (P11)', async () => {
    const k = await key();
    const assets = 'app://penmoss/plugins/excalidraw/';
    const signed = await signRequest(
      k,
      { kind: 'plugin', network: [], frames: false, assets },
      NOW,
    );
    expect(signed).not.toBeNull();
    const verified = await verifyGrant(k, new URLSearchParams(signed!.query), NOW);
    expect(verified?.assets).toBe(assets);
    const csp = frameCsp(verified!, 'penmoss-frame://runner', '/frame');
    expect(csp).toContain(`script-src 'unsafe-inline' 'unsafe-eval' blob: ${assets};`);
    expect(csp).toContain(`font-src blob: data: ${assets};`);
    expect(csp).toContain(`base-uri penmoss-frame://runner ${assets};`);
    // A page never loads from another plugin's folder, only the offline Artifact Runtime (PEN-342 T3).
    expect(
      await signRequest(k, { kind: 'page', network: [], frames: false, assets }, NOW),
    ).toBeNull();
    expect(
      await signRequest(
        k,
        { kind: 'page', network: [], frames: false, assets: 'app://penmoss/plugins/pages/' },
        NOW,
      ),
    ).toBeNull();
    const runtimeAssets = 'app://penmoss/plugins/pages/runtime/';
    const pageSigned = await signRequest(
      k,
      { kind: 'page', network: [], frames: false, assets: runtimeAssets },
      NOW,
    );
    expect(pageSigned).not.toBeNull();
    expect((await verifyGrant(k, new URLSearchParams(pageSigned!.query), NOW))?.assets).toBe(
      runtimeAssets,
    );
    expect(
      await signRequest(
        k,
        {
          kind: 'page',
          network: [],
          frames: false,
          assets: 'app://penmoss/plugins/pages/runtime/../',
        },
        NOW,
      ),
    ).toBeNull();
    for (const bad of [
      'app://penmoss/plugins/x',
      'app://penmoss/plugins/../x/',
      'javascript:alert(1)//',
      'https://app.example/x/?q=1/',
      "https://app.example/x'/",
      'file:///etc/',
      // The app's own files, never anything but a plugin's folder.
      'app://penmoss/',
      'app://penmoss/assets/',
    ]) {
      expect(
        await signRequest(k, { kind: 'plugin', network: [], frames: false, assets: bad }, NOW),
        bad,
      ).toBeNull();
    }
  });
});
