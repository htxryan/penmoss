/**
 * The Mac app's preload API (T29, apps/desktop/src/preload.ts), as the web
 * app sees it on `window.penmossDesktop`. Absent in a browser. Every call
 * goes to the main process over IPC; the page never gets Node or Electron.
 * Since T59 (D49, A1037) it has no session, sign-in, open-in-browser or admin
 * requests: there is no server to sign in to.
 */
import type { ClipHost } from '@penmoss/core/clip';
import type { DesktopAi, DesktopAiAnswer, DesktopAiProvider, DesktopAiStatus } from './ai';
import type {
  DesktopAnalytics,
  DesktopAnalyticsStatus,
  LimitsPreview,
  PageEvent,
  PageEventRefs,
  ReportLogs,
} from './analytics';
import type { DesktopExtensionHost, ExtensionHostStatus } from './extension';
import type { DesktopFeedbackAnswer } from './feedback';
import type {
  DesktopFrameRequest,
  DesktopFrames,
  PageFolderApp,
  PageFolderApps,
  PageFolderChange,
  PageFolderOpened,
} from './frames';
import type {
  AgentServerInfo,
  CliInfo,
  DesktopGit,
  GitAddResult,
  GitAnswer,
  GitNotebookInfo,
  GitPendingPurge,
  LocalAgentInfo,
} from './git';
import type {
  BrowseError,
  DesktopGitHubAccount,
  DesktopGitHubBrowse,
  DesktopGitHubSignIn,
  DesktopGitHubToken,
  DesktopGitHubTokenStatus,
  FetchedPlugin,
  GitHubAccountChoice,
  GitHubAnswer,
  GitHubOwner,
  GitHubPluginAnswer,
  GitHubRepo,
  GitHubSignInState,
  GitHubVia,
  PluginOrigin,
  RepoFolder,
  RepoFolders,
  RepoList,
} from './github';
import type {
  DesktopMeaning,
  DesktopMeaningHit,
  DesktopMeaningNote,
  DesktopMeaningStatus,
} from './meaning';
import type {
  DesktopReleaseNote,
  DesktopReleaseNotes,
  DesktopReleaseNotesRelease,
  DesktopUpdateChannel,
  DesktopUpdatePhase,
  DesktopUpdates,
  DesktopUpdateState,
} from './updates';
import type {
  CaptureHotkey,
  ClipboardWrite,
  DesktopMenu,
  DesktopMenuItem,
  DesktopTheme,
  MacWindow,
  MacWindowState,
  MenuBar,
  MenuBarPin,
  MenuCommandEvent,
} from './window';

export type {
  AgentServerInfo,
  BrowseError,
  CaptureHotkey,
  CliInfo,
  ClipboardWrite,
  DesktopAiAnswer,
  DesktopAiProvider,
  DesktopAiStatus,
  DesktopAnalytics,
  DesktopAnalyticsStatus,
  DesktopFeedbackAnswer,
  DesktopFrameRequest,
  DesktopGit,
  DesktopGitHubAccount,
  DesktopGitHubBrowse,
  DesktopGitHubSignIn,
  DesktopGitHubToken,
  DesktopGitHubTokenStatus,
  DesktopMeaning,
  DesktopMeaningHit,
  DesktopMeaningNote,
  DesktopMeaningStatus,
  DesktopMenu,
  DesktopMenuItem,
  DesktopReleaseNote,
  DesktopReleaseNotes,
  DesktopReleaseNotesRelease,
  DesktopTheme,
  DesktopUpdateChannel,
  DesktopUpdatePhase,
  DesktopUpdates,
  DesktopUpdateState,
  ExtensionHostStatus,
  FetchedPlugin,
  GitAddResult,
  GitAnswer,
  GitHubAccountChoice,
  GitHubAnswer,
  GitHubOwner,
  GitHubPluginAnswer,
  GitHubRepo,
  GitHubSignInState,
  GitHubVia,
  GitNotebookInfo,
  GitPendingPurge,
  LimitsPreview,
  LocalAgentInfo,
  MacWindow,
  MacWindowState,
  MenuBar,
  MenuBarPin,
  MenuCommandEvent,
  PageEvent,
  PageEventRefs,
  PageFolderApp,
  PageFolderApps,
  PageFolderChange,
  PageFolderOpened,
  PluginOrigin,
  RepoFolder,
  RepoFolders,
  RepoList,
  ReportLogs,
};

export interface PenmossDesktop {
  readonly platform: string;
  readonly version: string;
  /**
   * Which window this page is: the main window, a note window (T45, A712) or the capture
   * window.
   */
  readonly window: 'main' | 'note' | 'capture';
  readonly menu: {
    set(menus: readonly DesktopMenu[]): void;
    onCommand(listener: (event: MenuCommandEvent) => void): () => void;
    /**
     * What main held until this main window's page listened (T51, A945): a command id (the menu
     * bar icon's Open Today's Journal), a path to show (a Quick Access note, a deep link), or
     * null. Asking also tells main the page listens now.
     */
    takePending(): Promise<string | { readonly path: string } | null>;
  };
  /**
   * The theme on screen (T28): its two backgrounds and the mode. The windows
   * behind the page take the variant macOS shows, and the next launch opens in it.
   */
  readonly theme: {
    set(theme: DesktopTheme): void;
  };
  readonly macWindow?: MacWindow;
  /** Browser extension native messaging host installer on this Mac (PEN-256, A1910). */
  readonly extensionHost?: DesktopExtensionHost;
  readonly menuBar?: MenuBar;
  /**
   * Git notebooks (T50). The capture window has `list` and `onChange` only: it files captures in
   * the Journal notebook and never runs an engine.
   */
  readonly git: DesktopGit;
  /**
   * Send feedback (T49, A798): `capturePage()` of this window as a PNG, taken as the form
   * opens, so it shows the screen behind the form. Null when it could not be taken. Absent in
   * the capture window.
   */
  readonly feedback?: {
    capture(): Promise<Uint8Array | null>;
    /**
     * Files the outbox's entry with the person's GitHub token, in the main process (T57, A1010):
     * the payload part and each screenshot's bytes. Answers the Worker's statuses and body.
     */
    file(
      payload: string,
      screenshots: ReadonlyArray<{ readonly type: string; readonly bytes: Uint8Array }>,
    ): Promise<DesktopFeedbackAnswer | null>;
  };
  /** The person's own GitHub token (T57, A1012): never read back. Absent in the capture window. */
  readonly githubToken?: DesktopGitHubToken;
  /** Auto-Update (T64 item 2, A1196): main and note windows (main changes it from the main one). */
  readonly updates?: DesktopUpdates;
  /** Search by meaning (T76): main and note windows. */
  readonly meaning?: DesktopMeaning;
  /** Usage analytics and the log file (PEN-137): main and note windows. */
  readonly analytics?: DesktopAnalytics;
  /** AI Descriptions' providers on this Mac (PEN-161): main and note windows. */
  readonly ai?: DesktopAi;
  /**
   * Plugin frames (PEN-296 T3): signs a frame's grant and gives its runner URL and token; null
   * when the request is refused. Main and note windows; in a browser, the relay signs it.
   */
  readonly frames?: DesktopFrames;
  readonly clipboard: {
    /** Only just after a key press or click, or a menu command (false otherwise). */
    write(data: ClipboardWrite): Promise<boolean>;
  };
  /**
   * Runs `save` before the window closes or the app quits, so the last
   * keystrokes are stored (the app waits up to 3 s).
   */
  /** `close`: a window closes or the app quits; `flush`: store only (#174 review). */
  onBeforeClose(save: (reason: 'close' | 'flush') => Promise<void>): () => void;
  /**
   * Another window stored changes: read them from IndexedDB. `ids` names the records it wrote
   * (T45, A711); absent, read everything (the capture window's save).
   */
  onStoreChanged(listener: (ids?: readonly string[]) => void): () => void;
  /**
   * This window stored these records (null: too many to name): the main process tells every
   * other window (T45, A711).
   */
  stored(ids: readonly string[] | null): void;
  /** In-app paths to open (deep links: `penmoss://note/<id>`). */
  onOpenPath(listener: (path: string) => void): () => void;
  /**
   * Web clips (PEN-213): the host fetches a captured link's page, its pictures and, where it
   * has a web view, a screenshot. Absent on a host that cannot fetch.
   */
  readonly clip?: ClipHost;
  /**
   * A page's folder on this Mac (PEN-334, PEN-333): Open In… writes the page's files there and
   * keeps them in step while the page is open; Launch Claude Code opens a terminal there.
   */
  readonly pageFolder?: {
    open(
      key: string,
      title: string,
      files: readonly PageFolderChange[],
    ): Promise<PageFolderOpened | null>;
    write(key: string, changes: readonly PageFolderChange[]): Promise<boolean>;
    close(key: string): Promise<boolean>;
    apps(): Promise<PageFolderApps | null>;
    openIn(key: string, using: PageFolderApp, entry: string): Promise<boolean>;
    launch(key: string, terminal: string, context: string): Promise<boolean>;
    onChanged(
      listener: (event: {
        readonly key: string;
        readonly changes: readonly PageFolderChange[];
      }) => void,
    ): () => void;
  };
  readonly capture: {
    /** Hides the capture window (after Escape, or a save: `saved` tells the main window). */
    done(saved: boolean): void;
    onShow(listener: () => void): () => void;
    /** Null when main refuses to say (a window that may not ask). */
    hotkey(): Promise<CaptureHotkey | null>;
    /** Null when main refuses it: a window that may not change it, or a shortcut too long. */
    setHotkey(accelerator: string): Promise<(CaptureHotkey & { readonly error?: string }) | null>;
  };
}

declare global {
  interface Window {
    penmossDesktop?: PenmossDesktop;
  }
}

export function desktop(): PenmossDesktop | null {
  return typeof window === 'undefined' ? null : (window.penmossDesktop ?? null);
}

/** The app in a browser, served by a relay at `/app` (PEN-201, A1711). */
export const onRelay = (bridge: PenmossDesktop | null = desktop()): boolean =>
  bridge?.platform === 'relay';

/** The browser extension host (PEN-254, A1899). */
export const onExtension = (bridge: PenmossDesktop | null = desktop()): boolean =>
  bridge?.platform === 'extension';

/** The Mac app: a bridge, and neither a relay's nor an extension's. Mac-only rows ask this. */
export const onMac = (bridge: PenmossDesktop | null = desktop()): boolean =>
  bridge !== null && bridge.platform !== 'relay' && bridge.platform !== 'extension';
