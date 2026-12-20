/** Auto-update and release notes host contracts (T64, PEN-108, PEN-110). */
import type {
  ReleaseNote,
  ReleaseNotesFile,
  ReleaseNotesRelease,
} from '@penmoss/core/release-notes';

export type DesktopUpdatePhase =
  'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'error';

/** Where updates come from (A1196): stable releases, or every build from main. */
export type DesktopUpdateChannel = 'stable' | 'alpha';

/** Auto-Update as main has it (apps/desktop/src/updater.ts `UpdateState`). */
export interface DesktopUpdateState {
  /** A signed build: it can check and install. */
  readonly supported: boolean;
  /** Checks at launch and every hour. */
  readonly auto: boolean;
  /** Stable (the default) or Alpha. */
  readonly channel: DesktopUpdateChannel;
  /** This app's version: `X.Y.Z`, `X.Y.Z-alpha.<run>`, or `0.1.<build>` from before. */
  readonly current: string;
  readonly phase: DesktopUpdatePhase;
  /** The newer build's version, once one is found. */
  readonly version: string | null;
  readonly percent: number | null;
  readonly message: string | null;
  readonly checkedAt: number | null;
  /**
   * The version before this one, on the first launches of a newer version until the notice is
   * answered (PEN-110); null otherwise.
   */
  readonly updatedFrom: string | null;
  /**
   * The version Penmoss ran before this one, kept after the notice is answered: where an Alpha
   * build's "In this version" starts. Null when not known (absent from before it was added).
   */
  readonly previousVersion?: string | null;
}

export interface DesktopUpdates {
  state(): Promise<DesktopUpdateState | null>;
  check(): Promise<DesktopUpdateState | null>;
  /** After a key press or click only (null otherwise). */
  setAuto(on: boolean): Promise<DesktopUpdateState | null>;
  /** After a key press or click only: keeps the channel and checks it at once. */
  setChannel(channel: DesktopUpdateChannel): Promise<DesktopUpdateState | null>;
  /** After a key press or click only: downloads the newer build, then restarts into it. */
  install(): Promise<DesktopUpdateState | null>;
  /**
   * After a click only: the notice after an update was answered, so it doesn't come back
   * (PEN-110).
   */
  acknowledge(): Promise<DesktopUpdateState | null>;
  onChange(listener: (state: DesktopUpdateState) => void): () => void;
  /**
   * The cached `release-notes.json` (PEN-108), null before main has one; asking also fetches a
   * newer one, at most once an hour.
   */
  notes(): Promise<DesktopReleaseNotes | null>;
  /** A newer `release-notes.json` came in. */
  onNotes(listener: (file: DesktopReleaseNotes) => void): () => void;
}

/** One release note, `release-notes.json` and a stable release in it: core's schema (PEN-227). */
export type DesktopReleaseNote = ReleaseNote;
export type DesktopReleaseNotesRelease = ReleaseNotesRelease;
export type DesktopReleaseNotes = ReleaseNotesFile;
