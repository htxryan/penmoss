/**
 * Pluggable backend for the browser extension host (PEN-254, A1899; PEN-255, A1901).
 *
 * The extension's pages run the Penmoss engine locally in IndexedDB and reach git, writers,
 * clip pictures and usage analytics through whichever backend is active: the Mac app's native
 * messaging host (T3), the owner's relay over a bearer token (T2), or a fake backend in tests.
 */
import type { ClipHost } from '@penmoss/core/clip';
import type { WriterRecord } from '@penmoss/git-notebook';
import type { DesktopAnalytics, GitAnswer, GitNotebookInfo } from '@penmoss/host-api';

export type ExtensionBackendKind = 'mac' | 'relay' | 'fake' | 'none';

export interface ExtensionStatusSnapshot {
  readonly kind: ExtensionBackendKind;
  readonly label: string;
  readonly writerLabel: string;
  readonly relayUrl: string | null;
  readonly login: string | null;
  readonly macVersion: string | null;
  readonly macAppRunning: boolean;
  readonly version: string;
}

export interface ExtensionBackend {
  readonly kind: ExtensionBackendKind;
  /** Live status label shown in the extension ("Through This Mac", "Through Your Relay", etc.). */
  readonly label: string;
  /** Writer label written into commits ("Chrome on this Mac", "Firefox on this Mac", etc.). */
  readonly writerLabel: string;
  /** Signed-in relay origin, if any. */
  readonly relayUrl: string | null;
  /** Signed-in GitHub login on the relay, if any. */
  readonly login: string | null;
  /** Penmoss for Mac version reported by native host, if connected. */
  readonly macVersion?: string | null;
  /** Whether the Penmoss Mac app is currently running. */
  readonly macAppRunning?: boolean;
  /** Extension build version. */
  readonly version: string;
  listNotebooks(): Promise<readonly GitNotebookInfo[]>;
  gitOp(localId: string, name: string, args: readonly unknown[]): Promise<GitAnswer<unknown>>;
  cancel?(localId: string): Promise<void>;
  writerSecret(localId: string, value?: string): Promise<GitAnswer<string | null>>;
  resumeWriter(localId: string): Promise<WriterRecord | null>;
  keepWriter(localId: string, record: WriterRecord): Promise<void>;
  readonly clip?: ClipHost;
  readonly analytics?: DesktopAnalytics;
  onChange?(listener: () => void): () => void;
  /** Refreshes the backend's status snapshot from the background worker. */
  refreshStatus?(): Promise<ExtensionStatusSnapshot>;
  /** Launches interactive sign-in to the user's relay (T2). */
  signInRelay?(
    relayUrl: string,
  ): Promise<
    | { readonly ok: true; readonly status: ExtensionStatusSnapshot }
    | { readonly ok: false; readonly error: string }
  >;
  /** Signs out of the relay and forgets its token (T2). */
  signOutRelay?(): Promise<void>;
  /** Opens a `penmoss://` deep link in Penmoss for Mac when connected (T3). */
  openInMac?(target: string): Promise<boolean>;
}

const OFFLINE: GitAnswer<never> = {
  ok: false,
  error: {
    code: 'offline',
    message: 'No Penmoss backend is connected. Connect this Mac or sign in to your relay.',
  },
};

/** Default unconfigured backend before Mac native host or relay sign-in is set up. */
export function emptyExtensionBackend(version = '0.0.0'): ExtensionBackend {
  return {
    kind: 'none',
    label: 'Not Connected',
    writerLabel: 'Browser Extension',
    relayUrl: null,
    login: null,
    version,
    listNotebooks: () => Promise.resolve([]),
    gitOp: () => Promise.resolve(OFFLINE),
    writerSecret: () => Promise.resolve(OFFLINE),
    resumeWriter: () => Promise.resolve(null),
    keepWriter: () => Promise.resolve(),
  };
}
