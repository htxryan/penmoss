import { describe, expect, it } from 'vitest';
import { wellKnownResponse } from '../src/well-known';
import { isAppPath } from '../src/app-route';

describe('well-known Universal Links and App Links (PEN-353)', () => {
  it('returns null when env vars are unset or invalid', () => {
    expect(wellKnownResponse('/.well-known/apple-app-site-association', {})).toBeNull();
    expect(
      wellKnownResponse('/.well-known/apple-app-site-association', { APPLE_TEAM_ID: 'bad' }),
    ).toBeNull();
    expect(wellKnownResponse('/.well-known/assetlinks.json', {})).toBeNull();
    expect(
      wellKnownResponse('/.well-known/assetlinks.json', { ANDROID_CERT_SHA256: 'not-a-hash' }),
    ).toBeNull();
  });

  it('serves apple-app-site-association when APPLE_TEAM_ID is valid', async () => {
    const res = wellKnownResponse('/.well-known/apple-app-site-association', {
      APPLE_TEAM_ID: 'AB12CD34EF',
    });
    expect(res?.status).toBe(200);
    expect(res?.headers.get('content-type')).toContain('application/json');
    const json = await res!.json<{
      applinks: { details: Array<{ appIDs: string[]; components: Array<{ '/': string }> }> };
    }>();
    expect(json.applinks.details[0]!.appIDs).toEqual(['AB12CD34EF.app.penmoss.mac']);
    expect(json.applinks.details[0]!.components[0]!['/']).toBe('/app/notes/*');
  });

  it('serves assetlinks.json when ANDROID_CERT_SHA256 is valid', async () => {
    const fp = Array(32).fill('AA').join(':');
    const res = wellKnownResponse('/.well-known/assetlinks.json', {
      ANDROID_CERT_SHA256: `${fp}, invalid`,
    });
    expect(res?.status).toBe(200);
    const json = await res!.json<
      Array<{
        target: { package_name: string; sha256_cert_fingerprints: string[] };
      }>
    >();
    expect(json[0]!.target.package_name).toBe('app.penmoss');
    expect(json[0]!.target.sha256_cert_fingerprints).toEqual([fp]);
  });

  it('accepts query and #fragment in isAppPath while rejecting traversal (PEN-351)', () => {
    expect(isAppPath('/app/notes/01M9VKJFSYZRV3ZDQXNTFN9ZJW#t3')).toBe(true);
    expect(isAppPath('/app/notes/01M9VKJFSYZRV3ZDQXNTFN9ZJW?heading=Plan#t3')).toBe(true);
    expect(isAppPath('/app/../etc/passwd')).toBe(false);
    expect(isAppPath('https://evil.example/app/')).toBe(false);
  });
});
