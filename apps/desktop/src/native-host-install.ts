/**
 * Browser extension native messaging host installer for Penmoss on Mac (PEN-256 T3, A1910).
 *
 * Writes a small wrapper script (`~/.penmoss/bin/penmoss-native-host`) invoking
 * `Penmoss CLI.app --penmoss-cli native-host` (A1339, so LaunchServices never activates the GUI
 * app), and writes `app.penmoss.mac.json` native messaging host manifests for every installed
 * Chromium browser (Chrome, Chrome Beta/Canary, Chromium, Edge, Brave, Arc, Vivaldi, Opera) and
 * Firefox-based browser (Firefox/Developer Edition/Nightly, Zen, LibreWolf) on macOS.
 */
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  CHROME_EXTENSION_ID,
  FIREFOX_EXTENSION_ID,
  NATIVE_HOST_NAME,
} from '@penmoss/core/extension';
import { shellWord } from './cli-command';
import { bestEffort } from '@penmoss/core/best-effort';

export type BrowserKind = 'chromium' | 'firefox';

export interface BrowserTarget {
  readonly id: string;
  readonly name: string;
  readonly kind: BrowserKind;
  /** Relative to user's home directory: where `app.penmoss.mac.json` lives. */
  readonly hostsDir: string;
  /** Relative to user's home (or absolute `/Applications/…` paths): present when installed. */
  readonly detectPaths: readonly string[];
}

/** All macOS Chromium and Firefox-based browsers supported by Penmoss's native messaging host. */
export const MAC_BROWSER_TARGETS: readonly BrowserTarget[] = [
  {
    id: 'chrome',
    name: 'Google Chrome',
    kind: 'chromium',
    hostsDir: 'Library/Application Support/Google/Chrome/NativeMessagingHosts',
    detectPaths: ['Library/Application Support/Google/Chrome', '/Applications/Google Chrome.app'],
  },
  {
    id: 'chrome-beta',
    name: 'Google Chrome Beta',
    kind: 'chromium',
    hostsDir: 'Library/Application Support/Google/Chrome Beta/NativeMessagingHosts',
    detectPaths: [
      'Library/Application Support/Google/Chrome Beta',
      '/Applications/Google Chrome Beta.app',
    ],
  },
  {
    id: 'chrome-canary',
    name: 'Google Chrome Canary',
    kind: 'chromium',
    hostsDir: 'Library/Application Support/Google/Chrome Canary/NativeMessagingHosts',
    detectPaths: [
      'Library/Application Support/Google/Chrome Canary',
      '/Applications/Google Chrome Canary.app',
    ],
  },
  {
    id: 'chromium',
    name: 'Chromium',
    kind: 'chromium',
    hostsDir: 'Library/Application Support/Chromium/NativeMessagingHosts',
    detectPaths: ['Library/Application Support/Chromium', '/Applications/Chromium.app'],
  },
  {
    id: 'edge',
    name: 'Microsoft Edge',
    kind: 'chromium',
    hostsDir: 'Library/Application Support/Microsoft Edge/NativeMessagingHosts',
    detectPaths: ['Library/Application Support/Microsoft Edge', '/Applications/Microsoft Edge.app'],
  },
  {
    id: 'brave',
    name: 'Brave',
    kind: 'chromium',
    hostsDir: 'Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts',
    detectPaths: [
      'Library/Application Support/BraveSoftware/Brave-Browser',
      '/Applications/Brave Browser.app',
    ],
  },
  {
    id: 'arc',
    name: 'Arc',
    kind: 'chromium',
    hostsDir: 'Library/Application Support/Arc/User Data/NativeMessagingHosts',
    detectPaths: ['Library/Application Support/Arc', '/Applications/Arc.app'],
  },
  {
    id: 'vivaldi',
    name: 'Vivaldi',
    kind: 'chromium',
    hostsDir: 'Library/Application Support/Vivaldi/NativeMessagingHosts',
    detectPaths: ['Library/Application Support/Vivaldi', '/Applications/Vivaldi.app'],
  },
  {
    id: 'opera',
    name: 'Opera',
    kind: 'chromium',
    hostsDir: 'Library/Application Support/com.operasoftware.Opera/NativeMessagingHosts',
    detectPaths: ['Library/Application Support/com.operasoftware.Opera', '/Applications/Opera.app'],
  },
  {
    id: 'firefox',
    name: 'Firefox',
    kind: 'firefox',
    hostsDir: 'Library/Application Support/Mozilla/NativeMessagingHosts',
    detectPaths: [
      'Library/Application Support/Firefox',
      '/Applications/Firefox.app',
      '/Applications/Firefox Developer Edition.app',
      '/Applications/Firefox Nightly.app',
    ],
  },
  {
    id: 'zen',
    name: 'Zen',
    kind: 'firefox',
    hostsDir: 'Library/Application Support/zen/NativeMessagingHosts',
    detectPaths: ['Library/Application Support/zen', '/Applications/Zen.app'],
  },
  {
    id: 'librewolf',
    name: 'LibreWolf',
    kind: 'firefox',
    hostsDir: 'Library/Application Support/LibreWolf/NativeMessagingHosts',
    detectPaths: ['Library/Application Support/LibreWolf', '/Applications/LibreWolf.app'],
  },
];

const NATIVE_HOST_MARKER =
  '# Written by Penmoss for Mac: native messaging host for the browser extension (A1910).';

interface BrowserConnectionView {
  readonly id: string;
  readonly name: string;
  readonly kind: BrowserKind;
  readonly installed: boolean;
  readonly connected: boolean;
  readonly stale: boolean;
  readonly manifestPath: string;
}

export interface NativeHostStatus {
  readonly wrapperPath: string;
  readonly wrapperState: 'installed' | 'stale' | 'missing';
  readonly browsers: readonly BrowserConnectionView[];
}

export interface NativeHostInstallerOptions {
  readonly home: string;
  readonly penmossHome: string;
  readonly cli: readonly string[];
  readonly targets?: readonly BrowserTarget[];
  readonly exists?: (path: string) => boolean;
}

/** Shell wrapper invoking `Penmoss CLI.app --penmoss-cli native-host`. */
export function nativeHostWrapperScript(cli: readonly string[]): string {
  return `#!/bin/sh\n${NATIVE_HOST_MARKER}\nexec ${[...cli, 'native-host'].map(shellWord).join(' ')} "$@"\n`;
}

/** Native messaging host manifest JSON for a Chromium or Firefox browser. */
export function nativeHostManifest(
  kind: BrowserKind,
  wrapperPath: string,
): Record<string, unknown> {
  const base = {
    name: NATIVE_HOST_NAME,
    description: 'Penmoss for Mac browser extension host',
    path: wrapperPath,
    type: 'stdio',
  };
  if (kind === 'chromium') {
    return {
      ...base,
      allowed_origins: [`chrome-extension://${CHROME_EXTENSION_ID}/`],
    };
  }
  return {
    ...base,
    allowed_extensions: [FIREFOX_EXTENSION_ID],
  };
}

export class NativeHostInstaller {
  private readonly targets: readonly BrowserTarget[];
  private readonly exists: (path: string) => boolean;
  readonly wrapperPath: string;

  constructor(private readonly options: NativeHostInstallerOptions) {
    this.targets = options.targets ?? MAC_BROWSER_TARGETS;
    this.exists = options.exists ?? existsSync;
    this.wrapperPath = join(options.penmossHome, 'bin', 'penmoss-native-host');
  }

  private manifestPathOf(target: BrowserTarget): string {
    return join(this.options.home, target.hostsDir, `${NATIVE_HOST_NAME}.json`);
  }

  private isInstalled(target: BrowserTarget): boolean {
    return target.detectPaths.some((p) =>
      this.exists(p.startsWith('/') ? p : join(this.options.home, p)),
    );
  }

  private expectedWrapper(): string {
    return nativeHostWrapperScript(this.options.cli);
  }

  private expectedManifest(kind: BrowserKind): string {
    return `${JSON.stringify(nativeHostManifest(kind, this.wrapperPath), null, 2)}\n`;
  }

  async status(): Promise<NativeHostStatus> {
    const expectedScript = this.expectedWrapper();
    const existingScript = await readFile(this.wrapperPath, 'utf8').catch(() => null);
    const wrapperState: 'installed' | 'stale' | 'missing' =
      existingScript === null
        ? 'missing'
        : existingScript === expectedScript
          ? 'installed'
          : 'stale';

    const browsers: BrowserConnectionView[] = [];
    for (const target of this.targets) {
      const manifestPath = this.manifestPathOf(target);
      const installed = this.isInstalled(target);
      const existingManifest = await readFile(manifestPath, 'utf8').catch(() => null);
      const expected = this.expectedManifest(target.kind);
      const connected = existingManifest !== null;
      const stale = connected && (existingManifest !== expected || wrapperState !== 'installed');
      browsers.push({
        id: target.id,
        name: target.name,
        kind: target.kind,
        installed,
        connected,
        stale,
        manifestPath,
      });
    }
    return {
      wrapperPath: this.wrapperPath,
      wrapperState,
      browsers,
    };
  }

  /** Writes the wrapper script and manifests for every detected installed browser. */
  async connect(): Promise<NativeHostStatus> {
    await mkdir(dirname(this.wrapperPath), { recursive: true, mode: 0o700 });
    await writeFile(this.wrapperPath, this.expectedWrapper(), { mode: 0o755 });
    await chmod(this.wrapperPath, 0o755);

    for (const target of this.targets) {
      if (!this.isInstalled(target)) continue;
      const manifestPath = this.manifestPathOf(target);
      await mkdir(dirname(manifestPath), { recursive: true });
      await writeFile(manifestPath, this.expectedManifest(target.kind), 'utf8');
    }
    return this.status();
  }

  /** Removes the Penmoss wrapper script and all Penmoss native messaging manifests. */
  async disconnect(): Promise<NativeHostStatus> {
    const existing = await readFile(this.wrapperPath, 'utf8').catch(() => null);
    if (existing?.includes(NATIVE_HOST_MARKER)) {
      await rm(this.wrapperPath, { force: true });
    }
    for (const target of this.targets) {
      const manifestPath = this.manifestPathOf(target);
      const raw = await readFile(manifestPath, 'utf8').catch(() => null);
      if (!raw) continue;
      await bestEffort(async () => {
        const parsed = JSON.parse(raw) as { name?: unknown };
        if (parsed.name === NATIVE_HOST_NAME) {
          await rm(manifestPath, { force: true });
        }
      });
    }
    return this.status();
  }

  /**
   * Called at app startup: if the native host was already connected and either the wrapper script
   * or any connected browser's manifest is stale (e.g. app moved or upgraded), rewrites them.
   */
  async refresh(): Promise<boolean> {
    const current = await this.status();
    const anyConnected = current.browsers.some((b) => b.connected);
    const anyStale = current.wrapperState === 'stale' || current.browsers.some((b) => b.stale);
    if (!anyConnected && current.wrapperState !== 'stale') return false;
    if (!anyStale) return false;

    await mkdir(dirname(this.wrapperPath), { recursive: true, mode: 0o700 });
    await writeFile(this.wrapperPath, this.expectedWrapper(), { mode: 0o755 });
    await chmod(this.wrapperPath, 0o755);

    for (const browser of current.browsers) {
      if (!browser.connected && !browser.installed) continue;
      const target = this.targets.find((t) => t.id === browser.id)!;
      if (browser.connected || browser.installed) {
        await mkdir(dirname(browser.manifestPath), { recursive: true });
        await writeFile(browser.manifestPath, this.expectedManifest(target.kind), 'utf8');
      }
    }
    return true;
  }
}
