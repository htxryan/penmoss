/**
 * Where the Mac app's updates come from (A1149): the release feeds by channel, which builds are
 * newer, and the updater's surface (T21 of PEN-219 moved them out of updater.ts).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type {
  DesktopUpdateChannel,
  DesktopUpdatePhase,
  DesktopUpdateState,
} from '../../web/src/desktop/bridge';

const RELEASES_URL = 'https://github.com/htxryan/penmoss/releases';
export const CHECK_EVERY_MS = 60 * 60 * 1000;

export type UpdateMode = 'development' | 'unsigned' | 'enabled';

export function updateMode(packaged: boolean, resourcesPath: string): UpdateMode {
  if (!packaged) return 'development';
  return existsSync(join(resourcesPath, 'app-update.yml')) ? 'enabled' : 'unsigned';
}

export type UpdateChannel = DesktopUpdateChannel;

/** Where each channel's feed and zips are (P6). */
export const FEED_URLS: Readonly<Record<UpdateChannel, string>> = {
  stable: `${RELEASES_URL}/latest/download`,
  alpha: `${RELEASES_URL}/download/alpha`,
};

/** electron-updater's channel for each: its feed is `<channel>-mac.yml`. */
const UPDATER_CHANNELS: Readonly<Record<UpdateChannel, string>> = {
  stable: 'latest',
  alpha: 'alpha',
};

/** A channel's feed: public, so no token goes with it. */
export function genericFeed(channel: UpdateChannel = 'stable') {
  return { provider: 'generic', url: FEED_URLS[channel] } as const;
}

/**
 * Points electron-updater at a channel's feed. Setting `channel` turns on `allowDowngrade`
 * (electron-updater's own rule, for leaving a beta), so it is turned off again: switching never
 * installs an older version.
 */
export function point(updater: Updater, channel: UpdateChannel): void {
  updater.setFeedURL(genericFeed(channel));
  updater.channel = UPDATER_CHANNELS[channel];
  updater.allowDowngrade = false;
}

export type UpdatePhase = DesktopUpdatePhase;

/** What Settings → Updates and the update notice show: the page's own type (ipc-contract.ts). */
export type UpdateState = DesktopUpdateState;

/** `X.Y.Z` or `X.Y.Z-pre.N` as numbers; a prerelease sorts before its release. */
function versionParts(version: string): number[] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-[a-z]+\.(\d+))?$/.exec(version);
  if (!match) return null;
  const [, major, minor, patch, pre] = match;
  return [
    Number(major),
    Number(minor),
    Number(patch),
    pre === undefined ? Number.MAX_SAFE_INTEGER : Number(pre),
  ];
}

/** `a` is a newer version than `b` (false when either doesn't read). */
export function isNewer(a: string, b: string): boolean {
  const x = versionParts(a);
  const y = versionParts(b);
  if (!x || !y) return false;
  for (let i = 0; i < x.length; i++) {
    if (x[i] !== y[i]) return (x[i] ?? 0) > (y[i] ?? 0);
  }
  return false;
}

/** What `Updates` uses of electron-updater's `autoUpdater`. */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  /** electron-updater's channel; setting it turns `allowDowngrade` on (`point`). */
  channel: string | null;
  allowDowngrade: boolean;
  setFeedURL(options: ReturnType<typeof genericFeed>): void;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(): void;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'update-available', listener: (info: { version: string }) => void): unknown;
  on(event: 'update-not-available', listener: () => void): unknown;
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown;
  on(event: 'update-downloaded', listener: (info: { version: string }) => void): unknown;
}
