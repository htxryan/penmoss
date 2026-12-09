import { describe, expect, it } from 'vitest';
import {
  frameKey,
  frameToken,
  GRANT_TTL_MS,
  newNonce,
  signGrant,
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
      'localhost:3000',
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
    ]) {
      expect(validNetworkHost(host)).toBe(false);
    }
  });

  it('builds its CSP: its own blobs and its granted hosts, nothing else', () => {
    const csp = frameCsp(grant(), 'penmoss-frame://runner');
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain('connect-src blob: data: https://api.open-meteo.com');
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain('sandbox allow-scripts');
    expect(csp).toContain('base-uri penmoss-frame://runner');
    expect(frameCsp(grant({ network: [], frames: true }), 'https://relay.example')).toContain(
      'frame-src https://relay.example',
    );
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
});
