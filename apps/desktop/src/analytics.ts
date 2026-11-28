/**
 * Usage analytics in the Mac app's main process (PEN-137): core's host (`@penmoss/core/analytics/
 * host`, shared with a browser's record on its relay, A1713), keeping the answer in
 * `~/.penmoss/analytics.json` (shared with the CLI and the MCP server) and the ref key beside it in
 * `~/.penmoss/analytics-key`, never in it. Main stamps each event from the page and its own (the
 * native menus, the menu bar icon, the capture hotkey, launch and quit), and the record's worker
 * thread stores it (`analytics-store.ts`); SQLite never runs here.
 * No Electron here: `services.ts` wires it to the app, and the tests run it as it is.
 */
import { unwatchFile, watchFile, type Stats } from 'node:fs';
import { channelOf, majorMinor, osOf, type ClientFields } from '@penmoss/core/analytics';
import {
  Analytics as HostAnalytics,
  type AnalyticsKeeping,
  type AnalyticsOptions as HostOptions,
} from '@penmoss/core/analytics/host';
import {
  readConsentFile,
  readRefKey,
  refKeyPathFor,
  renewRefKey,
  updateConsentFile,
} from '@penmoss/core/analytics/node';

export {
  parseLimitChanges,
  parsePageEvents,
  parsePageQuery,
  type AnalyticsStatus,
} from '@penmoss/core/analytics/host';

/** The answer and the ref key in `~/.penmoss`, beside each other. */
function fileKeeping(consentPath: string): AnalyticsKeeping {
  const keyPath = refKeyPathFor(consentPath);
  return {
    read: () => readConsentFile(consentPath),
    update: (change) => updateConsentFile(change, consentPath),
    refKey: () => readRefKey(keyPath),
    renewRefKey: () => void renewRefKey(keyPath),
  };
}

interface AnalyticsOptions extends Omit<HostOptions, 'keeping'> {
  /** `~/.penmoss/analytics.json` (PENMOSS_HOME's). */
  readonly consentPath: string;
}

/** The Mac's analytics: core's host over the files in `~/.penmoss`. */
export class Analytics extends HostAnalytics {
  constructor(options: AnalyticsOptions) {
    super({ ...options, keeping: fileKeeping(options.consentPath) });
  }
}

/** A version the catalogue's check takes ("0.2.2", "0.2.2-alpha.1185"), else "0.0.0". */
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[a-z0-9.]{1,20})?$/;

/**
 * The fields every event from the Mac app carries: the channel by core's `channelOf` (a
 * development build is `dev`, an Alpha build `alpha`, else `stable`), the CLI's rule too; the OS
 * version as major.minor only.
 */
export function macFields(options: {
  readonly version: string;
  readonly packaged: boolean;
  readonly platform: NodeJS.Platform;
  readonly systemVersion: string;
}): Omit<ClientFields, 'sizeClass'> {
  const version = VERSION.test(options.version) ? options.version : '0.0.0';
  return {
    client: 'mac',
    actor: 'person',
    version,
    channel: channelOf(version, options.packaged),
    os: osOf(options.platform),
    osVersion: majorMinor(options.systemVersion),
  };
}

/**
 * Watches the consent file for another process's change (the CLI's `penmoss analytics …`), by
 * polling its stat: the file is replaced by a rename, and a folder watch can run out of the
 * system's watchers on a busy Mac. `onChange` once the changes pause.
 */
export function watchConsent(
  path: string,
  onChange: () => void,
  debounceMs = 200,
  intervalMs = 1000,
): { close(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const listener = (current: Stats, previous: Stats) => {
    if (
      current.mtimeMs === previous.mtimeMs &&
      current.ino === previous.ino &&
      current.size === previous.size
    ) {
      return;
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, debounceMs);
  };
  watchFile(path, { persistent: false, interval: intervalMs }, listener);
  return {
    close: () => {
      if (timer) clearTimeout(timer);
      unwatchFile(path, listener);
    },
  };
}
