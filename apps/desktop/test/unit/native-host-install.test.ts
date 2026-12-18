import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CHROME_EXTENSION_ID,
  FIREFOX_EXTENSION_ID,
  NATIVE_HOST_NAME,
} from '@penmoss/core/extension';
import {
  MAC_BROWSER_TARGETS,
  NativeHostInstaller,
  nativeHostManifest,
  nativeHostWrapperScript,
} from '../../src/native-host-install';

const temps: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'penmoss-nh-install-'));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Mac native messaging host installer (PEN-256 T3)', () => {
  it('covers all major Chromium and Firefox-based browsers on macOS', () => {
    const ids = MAC_BROWSER_TARGETS.map((t) => t.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'chrome',
        'chrome-beta',
        'chrome-canary',
        'chromium',
        'edge',
        'brave',
        'arc',
        'vivaldi',
        'opera',
        'firefox',
        'zen',
        'librewolf',
      ]),
    );
  });

  it('builds Chromium and Firefox manifests pinned to store extension IDs', () => {
    const chrome = nativeHostManifest('chromium', '/Users/test/.penmoss/bin/penmoss-native-host');
    expect(chrome).toEqual({
      name: NATIVE_HOST_NAME,
      description: 'Penmoss for Mac browser extension host',
      path: '/Users/test/.penmoss/bin/penmoss-native-host',
      type: 'stdio',
      allowed_origins: [`chrome-extension://${CHROME_EXTENSION_ID}/`],
    });

    const firefox = nativeHostManifest('firefox', '/Users/test/.penmoss/bin/penmoss-native-host');
    expect(firefox).toEqual({
      name: NATIVE_HOST_NAME,
      description: 'Penmoss for Mac browser extension host',
      path: '/Users/test/.penmoss/bin/penmoss-native-host',
      type: 'stdio',
      allowed_extensions: [FIREFOX_EXTENSION_ID],
    });
  });

  it('quotes CLI bundle path in wrapper script and writes manifests only for installed browsers', async () => {
    const root = tempDir();
    const home = join(root, 'home');
    const penmossHome = join(home, '.penmoss');
    // Simulate Chrome, Edge, Arc, Firefox, and Zen installed (and Brave/Opera NOT installed).
    mkdirSync(join(home, 'Library/Application Support/Google/Chrome'), { recursive: true });
    mkdirSync(join(home, 'Library/Application Support/Microsoft Edge'), { recursive: true });
    mkdirSync(join(home, 'Library/Application Support/Arc'), { recursive: true });
    mkdirSync(join(home, 'Library/Application Support/Firefox'), { recursive: true });
    mkdirSync(join(home, 'Library/Application Support/zen'), { recursive: true });

    const cli = [
      '/Applications/Penmoss.app/Contents/Helpers/Penmoss CLI.app/Contents/MacOS/Penmoss',
      '--penmoss-cli',
    ];
    const installer = new NativeHostInstaller({
      home,
      penmossHome,
      cli,
      // Avoid picking up real /Applications/*.app on Ryan's Mac during unit tests.
      exists: (p) =>
        p.startsWith('/Applications/')
          ? false
          : (() => {
              try {
                statSync(p);
                return true;
              } catch {
                return false;
              }
            })(),
    });

    const before = await installer.status();
    expect(before.wrapperState).toBe('missing');
    expect(before.browsers.filter((b) => b.installed).map((b) => b.id)).toEqual([
      'chrome',
      'edge',
      'arc',
      'firefox',
      'zen',
    ]);

    const after = await installer.connect();
    expect(after.wrapperState).toBe('installed');
    expect(after.browsers.filter((b) => b.connected).map((b) => b.id)).toEqual([
      'chrome',
      'edge',
      'arc',
      'firefox',
      'zen',
    ]);
    expect(after.browsers.filter((b) => b.stale)).toEqual([]);

    const wrapper = readFileSync(after.wrapperPath, 'utf8');
    expect(wrapper).toBe(nativeHostWrapperScript(cli));
    expect(wrapper).toContain(
      "'/Applications/Penmoss.app/Contents/Helpers/Penmoss CLI.app/Contents/MacOS/Penmoss' --penmoss-cli native-host",
    );

    // Simulate app moving to a new path -> stale detected -> refresh() rewrites automatically!
    const movedCli = [
      '/Users/test/Applications/Penmoss.app/Contents/Helpers/Penmoss CLI.app/Contents/MacOS/Penmoss',
      '--penmoss-cli',
    ];
    const movedInstaller = new NativeHostInstaller({
      home,
      penmossHome,
      cli: movedCli,
      exists: (p) =>
        p.startsWith('/Applications/')
          ? false
          : (() => {
              try {
                statSync(p);
                return true;
              } catch {
                return false;
              }
            })(),
    });
    const staleStatus = await movedInstaller.status();
    expect(staleStatus.wrapperState).toBe('stale');
    expect(staleStatus.browsers.filter((b) => b.stale).length).toBe(5);

    expect(await movedInstaller.refresh()).toBe(true);
    const refreshed = await movedInstaller.status();
    expect(refreshed.wrapperState).toBe('installed');
    expect(refreshed.browsers.filter((b) => b.stale)).toEqual([]);
    expect(await movedInstaller.refresh()).toBe(false);

    // Disconnect removes wrapper and manifests cleanly.
    const gone = await movedInstaller.disconnect();
    expect(gone.wrapperState).toBe('missing');
    expect(gone.browsers.filter((b) => b.connected)).toEqual([]);
  });
});
