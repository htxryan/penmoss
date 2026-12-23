import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { desktopConfig, GITHUB_CLIENT_ID, originOf } from '../../src/config';

interface BuilderConfig {
  publish: unknown;
  buildVersion?: string;
  mac: { identity?: string | null; sign?: (opts: Record<string, unknown>) => Promise<void> };
}

describe('configuration', () => {
  it('ignores the test overrides when packaged, whatever the environment says', () => {
    const env = {
      PENMOSS_USER_DATA: '/tmp/x',
      PENMOSS_WEB_ROOT: '/tmp/evil-web',
      PENMOSS_TEST_BASIC_TEXT_STORAGE: '1',
      PENMOSS_TEST_GITHUB_API: 'http://127.0.0.1:8791',
    };
    const packaged = desktopConfig({ env, packaged: true, appPath: '/Applications/P/app.asar' });
    expect(packaged).toMatchObject({
      userData: null,
      devTools: false,
      // A packaged app never seals a token with Linux's fixed-key basic_text backend.
      allowBasicTextStorage: false,
      githubApi: null,
    });
    expect(packaged.webRoot).toBe('/Applications/P/app.asar/dist/web');
    // No Penmoss server to point at (D49): nothing in the configuration names one.
    expect(Object.keys(packaged)).not.toContain('apiOrigin');
    expect(Object.keys(packaged)).not.toContain('appOrigin');
    const dev = desktopConfig({ env, packaged: false, appPath: '/src/desktop' });
    expect(dev).toMatchObject({
      webRoot: '/tmp/evil-web',
      userData: '/tmp/x',
      allowBasicTextStorage: true,
      githubApi: 'http://127.0.0.1:8791',
    });
    expect(desktopConfig({ env: {}, packaged: false, appPath: '/src/desktop' })).toMatchObject({
      allowBasicTextStorage: false,
    });
  });

  it('signs in with Penmoss’s own OAuth app, unless a test points GitHub at a stand-in (A1173)', () => {
    const config = (env: Record<string, string>, packaged = false) =>
      desktopConfig({ env, packaged, appPath: '/src/desktop' }).githubClientId;
    expect(config({}, true)).toBe(GITHUB_CLIENT_ID);
    expect(GITHUB_CLIENT_ID).toMatch(/^Ov23li[0-9A-Za-z]{14}$/);
    expect(config({})).toBe(GITHUB_CLIENT_ID);
    // A suite with a stand-in GitHub API never reaches the real github.com's sign-in.
    expect(config({ PENMOSS_TEST_GITHUB_API: 'http://127.0.0.1:8791' })).toBeNull();
    expect(
      config({
        PENMOSS_TEST_GITHUB_API: 'http://127.0.0.1:8791',
        PENMOSS_TEST_GITHUB_WEB: 'http://127.0.0.1:8791',
        PENMOSS_TEST_GITHUB_CLIENT_ID: 'Iv1.e2e0penmoss',
      }),
    ).toBe('Iv1.e2e0penmoss');
    // A packaged app takes neither from its environment.
    expect(
      config(
        { PENMOSS_TEST_GITHUB_API: 'http://127.0.0.1:8791', PENMOSS_TEST_GITHUB_CLIENT_ID: 'x' },
        true,
      ),
    ).toBe(GITHUB_CLIENT_ID);
  });

  it('finds the owner check in the app, and never takes another from a packaged app’s environment (T41, A504)', () => {
    const env = { PENMOSS_TEST_AUTH_HELPER: '/tmp/always-yes' };
    const packaged = (platform: NodeJS.Platform) =>
      desktopConfig({
        env,
        packaged: true,
        appPath: '/Applications/Penmoss.app/Contents/Resources/app.asar',
        resourcesPath: '/Applications/Penmoss.app/Contents/Resources',
        platform,
      }).authHelper;
    expect(packaged('darwin')).toBe('/Applications/Penmoss.app/Contents/Resources/auth/Penmoss');
    expect(packaged('linux')).toBeNull();
    const dev = (platform: NodeJS.Platform, vars: Record<string, string> = {}) =>
      desktopConfig({ env: vars, packaged: false, appPath: '/src/desktop', platform }).authHelper;
    expect(dev('darwin')).toBe('/src/desktop/dist/native/Penmoss');
    expect(dev('linux')).toBeNull();
    // The Playwright suite's stand-in, in an unpackaged build only.
    expect(dev('linux', env)).toBe('/tmp/always-yes');
  });

  it('finds the minimize addon in the app, in a development build, and nowhere off a Mac', () => {
    const addon = (platform: NodeJS.Platform, packaged: boolean) =>
      desktopConfig({
        env: {},
        packaged,
        appPath: '/src/desktop',
        resourcesPath: '/Applications/Penmoss.app/Contents/Resources',
        platform,
      }).minimizeAddon;
    expect(addon('darwin', true)).toBe(
      '/Applications/Penmoss.app/Contents/Resources/native/minimize.node',
    );
    expect(addon('darwin', false)).toBe('/src/desktop/dist/native/minimize.node');
    expect(addon('linux', true)).toBeNull();
    expect(addon('linux', false)).toBeNull();
  });

  it('accepts only bare http(s) origins', () => {
    expect(originOf('http://localhost:8787', 'X')).toBe('http://localhost:8787');
    expect(() => originOf('https://api.penmoss.app/api', 'X')).toThrow(/origin/);
    expect(() => originOf('file:///etc', 'X')).toThrow(/origin/);
  });
});

describe('the package configuration: update feed and signing (T29, A225, A403)', () => {
  const require = createRequire(import.meta.url);
  const configPath = require.resolve('../../electron-builder.config.cjs');
  /** electron-builder's configuration as it reads with `env` (it reads the environment on load). */
  function builderConfig(env: Record<string, string>): BuilderConfig {
    const saved = { ...process.env };
    for (const name of ['CSC_LINK', 'CSC_NAME', 'PENMOSS_BUILD_NUMBER', 'PENMOSS_APP_VERSION']) {
      delete process.env[name];
    }
    Object.assign(process.env, env);
    delete require.cache[configPath];
    try {
      return require(configPath) as BuilderConfig;
    } finally {
      process.env = saved;
    }
  }

  it('updates from GitHub Releases on its channel, and only signed builds (P6, A1188)', () => {
    const releases = 'https://github.com/htxryan/penmoss/releases';
    const latest = [{ provider: 'generic', url: `${releases}/latest/download`, channel: 'latest' }];
    const alpha = [{ provider: 'generic', url: `${releases}/download/alpha`, channel: 'alpha' }];
    expect(builderConfig({ CSC_NAME: 'Dev' }).publish).toEqual(latest);
    expect(builderConfig({ CSC_LINK: 'cert.p12', PENMOSS_APP_VERSION: '0.2.0' }).publish).toEqual(
      latest,
    );
    expect(
      builderConfig({ CSC_LINK: 'cert.p12', PENMOSS_APP_VERSION: '0.2.0-rc.1' }).publish,
    ).toEqual(latest);
    expect(
      builderConfig({ CSC_LINK: 'cert.p12', PENMOSS_APP_VERSION: '0.2.1-alpha.1510' }).publish,
    ).toEqual(alpha);
    expect(builderConfig({}).publish).toBeNull();
    expect(builderConfig({ PENMOSS_APP_VERSION: '0.2.1-alpha.1510' }).publish).toBeNull();
  });

  it('takes the version CI gives it (P5): alpha builds keep build names, stable ones version names (P2)', () => {
    type Built = BuilderConfig & {
      extraMetadata?: { version?: string };
      mac: { artifactName?: string };
    };
    const alpha = builderConfig({
      PENMOSS_BUILD_NUMBER: '1510',
      PENMOSS_APP_VERSION: '0.2.0-alpha.1510',
    }) as Built;
    expect(alpha.extraMetadata).toEqual({ version: '0.2.0-alpha.1510' });
    expect(alpha.buildVersion).toBe('1510');
    expect(alpha.mac.artifactName).toBe('penmoss-mac-1510.${ext}');
    const stable = builderConfig({
      PENMOSS_BUILD_NUMBER: '1520',
      PENMOSS_APP_VERSION: '0.2.0',
    }) as Built;
    expect(stable.extraMetadata).toEqual({ version: '0.2.0' });
    expect(stable.mac.artifactName).toBe('penmoss-mac-0.2.0.${ext}');
    expect(() => builderConfig({ PENMOSS_APP_VERSION: '0.2' })).toThrow(/not a version/);
    expect(() => builderConfig({ PENMOSS_APP_VERSION: '1.0.0; rm' })).toThrow(/not a version/);
  });

  it('versions each CI build 0.1.<run> and names its zip for the build (A1015)', () => {
    const built = builderConfig({ PENMOSS_BUILD_NUMBER: '412' }) as BuilderConfig & {
      extraMetadata?: { version?: string };
      mac: { artifactName?: string };
    };
    expect(built.extraMetadata).toEqual({ version: '0.1.412' });
    // electron-builder's own macro: penmoss-mac-412.zip and penmoss-mac-412.dmg.
    expect(built.mac.artifactName).toBe('penmoss-mac-412.${ext}');
    const local = builderConfig({}) as typeof built;
    expect(local.extraMetadata).toBeUndefined();
    expect(local.mac.artifactName).toBeUndefined();
    expect(() => builderConfig({ PENMOSS_BUILD_NUMBER: '1; rm' })).not.toThrow();
    expect(builderConfig({ PENMOSS_BUILD_NUMBER: '1; rm' }).buildVersion).toBeUndefined();
  });

  it('signs ad hoc without a certificate, never with an identity from the keychain (A403)', async () => {
    const signed = builderConfig({ CSC_LINK: 'cert.p12' }).mac;
    expect(signed.identity).toBeUndefined();
    expect(signed.sign).toBeUndefined();

    const { mac } = builderConfig({});
    expect(mac.identity).toBe('-');
    // electron-builder may hand the hook an identity it matched in the keychain: it must not
    // reach codesign.
    const osxSign = require.resolve('@electron/osx-sign');
    const calls: Record<string, unknown>[] = [];
    require.cache[osxSign] = {
      exports: { signAsync: (opts: Record<string, unknown>) => void calls.push(opts) },
    } as unknown as NodeJS.Module;
    try {
      await mac.sign?.({
        app: '/out/Penmoss.app',
        identity: 'ABCDEF Developer ID Application: Someone-Else (TEAM)',
        keychain: '/Users/me/Library/Keychains/login.keychain-db',
        optionsForFile: () => ({ entitlements: 'entitlements.plist', hardenedRuntime: true }),
      });
    } finally {
      delete require.cache[osxSign];
    }
    expect(calls).toHaveLength(1);
    const [opts] = calls as [{ optionsForFile: (file: string) => unknown }];
    expect(opts).toMatchObject({
      app: '/out/Penmoss.app',
      identity: '-',
      identityValidation: false,
      keychain: undefined,
    });
    expect(opts.optionsForFile('/out/Penmoss.app')).toEqual({
      entitlements: 'entitlements.plist',
      hardenedRuntime: true,
      timestamp: 'none',
    });
  });

  it('ships the owner check and the minimize addon in a Mac app, built before packing (T41, A504)', async () => {
    const config = builderConfig({}) as BuilderConfig & {
      beforePack: (context: { electronPlatformName: string }) => Promise<void>;
      mac: { extraResources?: unknown };
    };
    expect(config.mac.extraResources).toEqual([
      { from: 'dist/native/Penmoss', to: 'auth/Penmoss' },
      { from: 'dist/native/minimize.node', to: 'native/minimize.node' },
    ]);
    // Nothing to build for another platform's package.
    await expect(config.beforePack({ electronPlatformName: 'linux' })).resolves.toBeUndefined();
    if (process.platform !== 'darwin') {
      // A Mac package built where swiftc cannot run fails, rather than ship without the check.
      await expect(config.beforePack({ electronPlatformName: 'darwin' })).rejects.toThrow(
        /only on macOS/,
      );
    }
  });

  it('numbers the build with the CI run (A403)', () => {
    expect(builderConfig({ PENMOSS_BUILD_NUMBER: '123' }).buildVersion).toBe('123');
    expect(builderConfig({}).buildVersion).toBeUndefined();
  });

  it('only attaches Universal Links entitlements when a provisioning profile is supplied (PEN-353)', () => {
    const buildDir = join(import.meta.dirname, '../../build');
    // electron-builder auto-discovers build/entitlements.mac.plist when hardenedRuntime is on;
    // associated-domains there without an embedded profile causes AMFI to SIGKILL on launch.
    expect(existsSync(join(buildDir, 'entitlements.mac.plist'))).toBe(false);
    expect(existsSync(join(buildDir, 'entitlements.universal-links.plist'))).toBe(true);

    const withoutProfile = builderConfig({}).mac as Record<string, unknown>;
    expect(withoutProfile['entitlements']).toBeUndefined();
    expect(withoutProfile['entitlementsInherit']).toBeUndefined();
    expect(withoutProfile['provisioningProfile']).toBeUndefined();

    const withProfile = builderConfig({
      PENMOSS_MAC_PROVISIONING_PROFILE: '/tmp/penmoss.provisionprofile',
    }).mac as Record<string, unknown>;
    expect(withProfile['entitlements']).toBe('build/entitlements.universal-links.plist');
    expect(withProfile['entitlementsInherit']).toBe('build/entitlements.universal-links.plist');
    expect(withProfile['provisioningProfile']).toBe('/tmp/penmoss.provisionprofile');
  });
});
