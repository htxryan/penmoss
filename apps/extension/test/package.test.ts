import { describe, expect, it } from 'vitest';
import { DEFAULT_ALLOWED_EXTENSION_IDS, NATIVE_HOST_NAME } from '@penmoss/core/extension';
import { CHROME_EXTENSION_ID, FIREFOX_EXTENSION_ID } from '../src/extension-id';
import { buildManifest } from '../src/manifest';

describe('extension release packaging contract (PEN-262 T7)', () => {
  it('wires both pinned store IDs into relay DEFAULT_ALLOWED_EXTENSION_IDS', () => {
    expect(DEFAULT_ALLOWED_EXTENSION_IDS).toContain(CHROME_EXTENSION_ID);
    expect(DEFAULT_ALLOWED_EXTENSION_IDS).toContain(FIREFOX_EXTENSION_ID);
    expect(NATIVE_HOST_NAME).toBe('app.penmoss.mac');
  });

  it('omits Chrome manifest key when built with includeKey: false for CWS re-signing', () => {
    const devManifest = buildManifest('chrome', { version: '1.0.0' });
    const storeManifest = buildManifest('chrome', { version: '1.0.0', includeKey: false });
    expect(typeof devManifest['key']).toBe('string');
    expect(storeManifest['key']).toBeUndefined();
  });

  it('pins the Firefox AMO gecko ID and strict minimum version', () => {
    const firefox = buildManifest('firefox', { version: '1.0.0' });
    expect(firefox['browser_specific_settings']).toEqual({
      gecko: {
        id: FIREFOX_EXTENSION_ID,
        strict_min_version: '128.0',
      },
    });
  });
});
