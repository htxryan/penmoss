/**
 * Plug-in frames on the Mac (PEN-296 T3): main signs a frame's grant with its own key and
 * serves the runner under the grant's CSP at `penmoss-frame://runner/frame`; a frame inside an
 * app page may show only that, a blob: or a blank document.
 */
import { describe, expect, it } from 'vitest';
import { isFrameUrl, serveFrame, signFrame } from '../../src/frames';

describe('the runner on the Mac', () => {
  it('serves a URL it signed under that grant’s CSP, with the frame’s token', async () => {
    const signed = await signFrame({ kind: 'plugin', network: ['api.example.com'], frames: true });
    expect(signed?.url).toMatch(/^penmoss-frame:\/\/runner\/frame\?g=/);
    const response = await serveFrame(new Request(signed!.url));
    expect(response.status).toBe(200);
    const csp = response.headers.get('content-security-policy') ?? '';
    expect(csp).toContain('connect-src blob: data: https://api.example.com');
    expect(csp).toContain('frame-src penmoss-frame://runner/frame;');
    expect(csp).toContain('sandbox allow-scripts');
    expect(await response.text()).toContain(signed!.token);
  });

  it('refuses a URL it didn’t sign, a changed grant, other paths and bad requests', async () => {
    const signed = await signFrame({ kind: 'page', network: [], frames: false });
    const forged = signed!.url.replace(/g=[^&]+/, (g) => `${g}x`);
    expect((await serveFrame(new Request(forged))).status).toBe(403);
    expect((await serveFrame(new Request('penmoss-frame://runner/frame'))).status).toBe(403);
    expect((await serveFrame(new Request('penmoss-frame://runner/other'))).status).toBe(404);
    expect((await serveFrame(new Request('penmoss-frame://elsewhere/frame'))).status).toBe(404);
    expect(await signFrame({ kind: 'plugin', network: ['not a host'], frames: false })).toBeNull();
    expect(await signFrame({ kind: 'admin', network: [], frames: false })).toBeNull();
    expect(await signFrame(null)).toBeNull();
  });

  it('lets a frame inside a page show only the runner, a blob: or a blank document', () => {
    expect(isFrameUrl('penmoss-frame://runner/frame?g=a&s=b')).toBe(true);
    expect(isFrameUrl('blob:app://penmoss/1234')).toBe(true);
    expect(isFrameUrl('about:blank')).toBe(true);
    expect(isFrameUrl('https://example.com/')).toBe(false);
    expect(isFrameUrl('app://penmoss/settings')).toBe(false);
    expect(isFrameUrl('penmoss-frame://runner/other')).toBe(false);
    expect(isFrameUrl('file:///etc/passwd')).toBe(false);
  });
});
