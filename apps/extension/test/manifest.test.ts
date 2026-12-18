import { describe, expect, it } from 'vitest';
import {
  CHROME_EXTENSION_ID,
  CHROME_EXTENSION_PUBLIC_KEY,
  extensionIdFromPublicKey,
  FIREFOX_EXTENSION_ID,
} from '../src/extension-id';
import { buildManifest, EXTENSION_PAGES } from '../src/manifest';

describe('extension manifest (PEN-254 T1)', () => {
  it('derives a stable 32-char Chromium extension ID matching CHROME_EXTENSION_ID', () => {
    const derived = extensionIdFromPublicKey(CHROME_EXTENSION_PUBLIC_KEY);
    expect(derived).toMatch(/^[a-p]{32}$/);
    expect(derived).toBe(CHROME_EXTENSION_ID);
  });

  it('builds a Chrome/Chromium MV3 manifest with side_panel, service_worker, pinned key and CSP', () => {
    const manifest = buildManifest('chrome', { version: '0.1.0' });
    expect(manifest['manifest_version']).toBe(3);
    expect(manifest['key']).toBe(CHROME_EXTENSION_PUBLIC_KEY);
    expect(manifest['side_panel']).toEqual({ default_path: 'panel.html' });
    expect(manifest['background']).toEqual({ service_worker: 'background.js', type: 'module' });
    expect(manifest['permissions']).toEqual([
      'storage',
      'identity',
      'nativeMessaging',
      'sidePanel',
      'activeTab',
      'scripting',
      'contextMenus',
    ]);
    expect(manifest['optional_permissions']).toEqual(['debugger']);
    expect(manifest['options_ui']).toEqual({ page: 'options.html', open_in_tab: true });
    expect(manifest['chrome_url_overrides']).toEqual({ newtab: 'newtab.html' });
    expect(manifest['sidebar_action']).toBeUndefined();
    expect(manifest['browser_specific_settings']).toBeUndefined();
    const csp = (manifest['content_security_policy'] as { extension_pages: string })
      .extension_pages;
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-eval');
  });

  it('builds a Firefox MV3 manifest with sidebar_action, gecko ID and background scripts', () => {
    const manifest = buildManifest('firefox', { version: '0.1.0' });
    expect(manifest['manifest_version']).toBe(3);
    expect(manifest['key']).toBeUndefined();
    expect(manifest['side_panel']).toBeUndefined();
    expect(manifest['sidebar_action']).toMatchObject({
      default_panel: 'panel.html',
      default_title: 'Penmoss',
    });
    expect(manifest['background']).toEqual({ scripts: ['background.js'], type: 'module' });
    expect(manifest['permissions']).toEqual([
      'storage',
      'identity',
      'nativeMessaging',
      'activeTab',
      'scripting',
      'contextMenus',
    ]);
    expect(manifest['chrome_url_overrides']).toEqual({ newtab: 'newtab.html' });
    expect(manifest['browser_specific_settings']).toEqual({
      gecko: { id: FIREFOX_EXTENSION_ID, strict_min_version: '128.0' },
    });
  });

  it('declares all five extension page names', () => {
    expect(EXTENSION_PAGES).toEqual(['panel', 'popup', 'options', 'newtab', 'note']);
  });
});
