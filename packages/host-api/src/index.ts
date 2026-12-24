/**
 * The host bridge API (`window.penmossDesktop`): portable git transport & sync core, with
 * optional Mac-only shell capabilities (`menu`, `theme`, `capture`, `agents`, `cli`,
 * `githubSignIn`, `gitOwnerChecks`, etc.) so Relay, Extension, and capture windows never fake
 * stubs for features they do not implement.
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
import {
  EXTENSION_HOST,
  MAC_HOST,
  RELAY_HOST,
  WEB_HOST,
  type HostDescriptor,
  type HostWords,
} from './host';
import {
  isHostGit,
  type AgentServerInfo,
  type CliInfo,
  type DesktopAgents,
  type DesktopCli,
  type GitAddInput,
  type GitAddResult,
  type GitAnswer,
  type GitNotebookInfo,
  type GitPendingPurge,
  type GitRefusal,
  type HostGit,
  type HostGitManage,
  type HostGitOwnerChecks,
  type HostNotebookList,
  type LocalAgentInfo,
  type RelayNotebookInfo,
} from './git';
import type {
  BrowseError,
  DesktopGitHubAccount,
  DesktopGitHubBrowse,
  DesktopGitHubSignIn,
  DesktopGitHubToken,
  DesktopGitHubTokenRemoveResult,
  DesktopGitHubTokenSaveResult,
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
  AppSession,
  ExtensionAppSession,
  ExtensionTokenSummary,
  RelayAddBridge,
} from './relay-bridge';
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

export { EXTENSION_HOST, isHostGit, MAC_HOST, RELAY_HOST, WEB_HOST };
export type {
  AgentServerInfo,
  AppSession,
  BrowseError,
  CaptureHotkey,
  CliInfo,
  ClipboardWrite,
  DesktopAgents,
  DesktopAiAnswer,
  DesktopAiProvider,
  DesktopAiStatus,
  DesktopAnalytics,
  DesktopAnalyticsStatus,
  DesktopCli,
  DesktopFeedbackAnswer,
  DesktopFrameRequest,
  DesktopGitHubAccount,
  DesktopGitHubBrowse,
  DesktopGitHubSignIn,
  DesktopGitHubToken,
  DesktopGitHubTokenRemoveResult,
  DesktopGitHubTokenSaveResult,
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
  ExtensionAppSession,
  ExtensionHostStatus,
  ExtensionTokenSummary,
  FetchedPlugin,
  GitAddInput,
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
  GitRefusal,
  HostDescriptor,
  HostGit,
  HostGitManage,
  HostGitOwnerChecks,
  HostNotebookList,
  HostWords,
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
  RelayAddBridge,
  RelayNotebookInfo,
  RepoFolder,
  RepoFolders,
  RepoList,
  ReportLogs,
};

export interface PenmossDesktop {
  /** Host identity, device copy, and capabilities declared once by the host (A1711). */
  readonly host: HostDescriptor;
  readonly version: string;
  /**
   * Which window this page is: the main window, a note window (T45, A712) or the capture
   * window.
   */
  readonly window: 'main' | 'note' | 'capture';
  /** Native application menu (Mac app only). */
  readonly menu?: {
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
   * The theme on screen (T28, Mac app only): its two backgrounds and the mode. The windows
   * behind the page take the variant macOS shows, and the next launch opens in it.
   */
  readonly theme?: {
    set(theme: DesktopTheme): void;
  };
  readonly macWindow?: MacWindow;
  /** Browser extension native messaging host installer on this Mac (PEN-256, A1910). */
  readonly extensionHost?: DesktopExtensionHost;
  readonly menuBar?: MenuBar;
  /**
   * Git notebooks (T50): portable transport on Mac/Relay/Extension, or list-only in the capture
   * window and Relay Add Notebook flow.
   */
  readonly git?: HostGit | HostNotebookList;
  /** Optional notebook management (add/remove/update/setToken/identity): Mac and Relay. */
  readonly gitManage?: HostGitManage;
  /** Optional Touch ID / OS owner checks for purge and history restore (Mac only). */
  readonly gitOwnerChecks?: HostGitOwnerChecks;
  /** Browsing GitHub repositories/branches/folders/plugins (Mac main window & Relay). */
  readonly github?: DesktopGitHubBrowse;
  /** GitHub device sign-in for Penmoss's OAuth app (Mac only, T82, A1170). */
  readonly githubSignIn?: DesktopGitHubSignIn;
  /** Local agents connected to git notebooks on this Mac (T54, A993). */
  readonly agents?: DesktopAgents;
  /** The `penmoss` CLI command installer on this Mac (A992). */
  readonly cli?: DesktopCli;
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
  readonly clipboard?: {
    /** Only just after a key press or click, or a menu command (false otherwise). */
    write(data: ClipboardWrite): Promise<boolean>;
  };
  /**
   * Runs `save` before the window closes or the app quits, so the last
   * keystrokes are stored (the app waits up to 3 s).
   * `close`: a window closes or the app quits; `flush`: store only (#174 review).
   */
  onBeforeClose?(save: (reason: 'close' | 'flush') => Promise<void>): () => void;
  /**
   * Another window stored changes: read them from IndexedDB. `ids` names the records it wrote
   * (T45, A711); absent, read everything (the capture window's save).
   */
  onStoreChanged?(listener: (ids?: readonly string[]) => void): () => void;
  /**
   * This window stored these records (null: too many to name): the main process tells every
   * other window (T45, A711).
   */
  stored?(ids: readonly string[] | null): void;
  /** In-app paths to open (deep links: `penmoss://note/<id>`, Mac app only). */
  onOpenPath?(listener: (path: string) => void): () => void;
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
  /**
   * The right-click menu for text (A2050, Mac app only): main says a right-click the page left
   * alone landed on, and the page asks for the menu, or opens one of its own instead.
   */
  readonly contextMenu?: {
    onAsked(listener: (clicked: { readonly misspelled: boolean }) => void): () => void;
    show(): void;
  };
  /**
   * File → Print… (A2054, Mac app only): the page gets ready, then asks for the print panel, which
   * answers once it is closed.
   */
  readonly print?: {
    onAsked(listener: () => void): () => void;
    show(): Promise<boolean>;
  };
  /** Quick Capture window & global hotkey (Mac app only). */
  readonly capture?: {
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
  const win = (globalThis as { readonly window?: { readonly penmossDesktop?: PenmossDesktop } })
    .window;
  return win?.penmossDesktop ?? null;
}

/**
 * The active host's descriptor: `bridge.host` when installed, `MAC_HOST` for partial Mac test
 * bridges that omit `host`, or `WEB_HOST` when running without a host bridge (A1711).
 */
export function host(bridge: PenmossDesktop | null = desktop()): HostDescriptor {
  if (!bridge) return WEB_HOST;
  return bridge.host ?? MAC_HOST;
}
