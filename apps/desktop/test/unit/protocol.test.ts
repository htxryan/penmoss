import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '@penmoss/host-api/csp';
import { resolveAsset, serveAsset } from '../../src/protocol';
import {
  ALLOWED_PERMISSIONS,
  appPath,
  downloadDialog,
  isAppUrl,
  isExternalUrl,
  openedLink,
} from '../../src/security';

const ID = '01JB7Q3V6M8K2T9RZ4XN5C1HPD';

describe('the bundled app on app://penmoss', () => {
  const root = mkdtempSync(join(tmpdir(), 'penmoss-web-'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>Penmoss</title>');
  writeFileSync(join(root, 'assets', 'app.js'), 'console.log(1)');
  writeFileSync(join(root, '..', 'penmoss-secret.txt'), 'outside');
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(join(root, '..', 'penmoss-secret.txt'), { force: true });
  });
  const get = (url: string, method = 'GET') => serveAsset(root, new Request(url, { method }));

  it('never resolves a path outside the bundle', () => {
    expect(resolveAsset(root, '/assets/app.js')).toBe(join(root, 'assets', 'app.js'));
    expect(resolveAsset(root, '/')).toBe(join(root, 'index.html'));
    expect(resolveAsset(root, '/../penmoss-secret.txt')).toBeNull();
    expect(resolveAsset(root, '/%2e%2e/penmoss-secret.txt')).toBeNull();
    expect(resolveAsset(root, '/assets/..%2f..%2fpenmoss-secret.txt')).toBeNull();
    expect(resolveAsset(root, '/a%00b')).toBeNull();
    expect(resolveAsset(root, '/%E0')).toBeNull();
    expect(resolveAsset(root, '/..\\penmoss-secret.txt')).toBeNull();
  });

  it('serves files with their types, app routes as index.html, and pages with the CSP', async () => {
    const script = await get('app://penmoss/assets/app.js');
    expect(script.status).toBe(200);
    expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(script.headers.get('x-content-type-options')).toBe('nosniff');
    expect(script.headers.get('content-security-policy')).toBeNull();

    const route = await get(`app://penmoss/notes/${ID}`);
    expect(route.status).toBe(200);
    expect(await route.text()).toContain('<title>Penmoss</title>');
    const csp = route.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("script-src 'self'");
    // Pages connect nowhere but the app itself (T59): git notebooks sync through main.
    expect(csp).toContain("connect-src 'self' blob:;");
    expect(csp).not.toMatch(/penmoss\.app|wss?:/);
    expect(csp).toContain("frame-ancestors 'none'");
    // One policy (A12): the page's own, the one the web suite runs the build under, which may
    // also frame the plugin runner's origin and nothing else (PEN-296 T3).
    expect(csp).toContain("frame-src 'self' blob: penmoss-frame://runner;");
    expect(csp).toBe(contentSecurityPolicy('penmoss-frame://runner'));
  });

  it('refuses missing files, other hosts and writes', async () => {
    expect((await get('app://penmoss/assets/missing.js')).status).toBe(404);
    expect((await get('app://other/index.html')).status).toBe(404);
    expect((await get('app://penmoss/', 'POST')).status).toBe(405);
    expect(await (await get('app://penmoss/', 'HEAD')).text()).toBe('');
  });
});

describe('links and navigation', () => {
  it('keeps the app on app://penmoss and sends only web and mail links outside', () => {
    expect(isAppUrl('app://penmoss/notes/x')).toBe(true);
    expect(isAppUrl('app://penmoss.evil/')).toBe(false);
    expect(isAppUrl('https://app.penmoss.app/')).toBe(false);
    expect(appPath(`app://penmoss/notes/${ID}?heading=Plan`)).toBe(`/notes/${ID}?heading=Plan`);
    expect(isExternalUrl('https://example.com')).toBe(true);
    expect(isExternalUrl('mailto:a@b.c')).toBe(true);
    expect(isExternalUrl('tel:+441234567890')).toBe(true);
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'smb://x/y', 'penmoss://x']) {
      expect(isExternalUrl(url)).toBe(false);
    }
  });

  it('opens a link a page opens in a new window in the browser, or an app page in the main window (A1565)', () => {
    // Settings → a notebook → Open on GitHub: `<a target="_blank">` to the repository.
    expect(
      openedLink('https://github.com/quantaservices/ryan-henderson-scratch/tree/dev/penmoss'),
    ).toEqual({ kind: 'browser' });
    expect(openedLink('http://git.example.com/me/notes')).toEqual({ kind: 'browser' });
    expect(openedLink(`app://penmoss/notes/${ID}`)).toEqual({
      kind: 'app',
      path: `/notes/${ID}`,
    });
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'app://penmoss.evil/x']) {
      expect(openedLink(url)).toBeNull();
    }
  });
});

describe('permissions a page may have', () => {
  it('writes to the clipboard, keeps its stores under low storage and shows an image full screen, and nothing else (A886, A948)', () => {
    expect([...ALLOWED_PERMISSIONS].sort()).toEqual([
      'clipboard-sanitized-write',
      'fullscreen',
      'persistent-storage',
    ]);
    for (const refused of [
      'geolocation',
      'notifications',
      'media',
      'clipboard-read',
      'openExternal',
    ]) {
      expect(ALLOWED_PERMISSIONS.has(refused)).toBe(false);
    }
  });
});

describe('downloads (R2-19)', () => {
  it('asks where to save each one, in Downloads by default, filtered to its kind', () => {
    expect(downloadDialog('Untitled-2026-11-14.excalidraw', '/Users/r/Downloads')).toEqual({
      title: 'Save',
      defaultPath: '/Users/r/Downloads/Untitled-2026-11-14.excalidraw',
      filters: [{ name: 'Excalidraw Scene', extensions: ['excalidraw'] }],
    });
    expect(downloadDialog('Garden.PNG', '/d').filters).toEqual([
      { name: 'PNG Image', extensions: ['png'] },
    ]);
    expect(downloadDialog('beds.svg', '/d').filters).toEqual([
      { name: 'SVG Image', extensions: ['svg'] },
    ]);
    // Another kind of file, or none named, still asks, with no filter.
    expect(downloadDialog('notes.txt', '/d')).toEqual({
      title: 'Save',
      defaultPath: '/d/notes.txt',
    });
    expect(downloadDialog('  ', '/d').defaultPath).toBe('/d/Untitled');
  });
});
