/**
 * The Mac app's preload API (T29, apps/desktop/src/preload.ts), as the web
 * app sees it on `window.penmossDesktop`. Absent in a browser. Every call
 * goes to the main process over IPC; the page never gets Node or Electron.
 * Since T59 (D49, A1037) it has no session, sign-in, open-in-browser or admin
 * requests: there is no server to sign in to.
 */
import type {
  ConsentAnswer,
  EventKind,
  ForgetResult,
  LimitKey,
  Limits,
  Page,
  PageQuery,
  Props,
  SizeClass,
  StateName,
} from '@penmoss/core/analytics';
import type {
  BrowseError,
  BrowseResult,
  FetchedPlugin,
  GitHubOwner,
  GitHubRepo,
  PluginOrigin,
  RepoFolders,
  RepoList,
} from '@penmoss/git-notebook/github-browse';
import type { ClipHost } from '@penmoss/core/clip';
import type { WriterRecord } from '@penmoss/git-notebook';
import type {
  ReleaseNote,
  ReleaseNotesFile,
  ReleaseNotesRelease,
} from '@penmoss/core/release-notes';

export type {
  BrowseError,
  FetchedPlugin,
  GitHubOwner,
  GitHubRepo,
  RepoFolder,
  RepoFolders,
  RepoList,
} from '@penmoss/git-notebook/github-browse';

/** One native menu item: a command, its title and its current shortcut. */
export interface DesktopMenuItem {
  readonly id: string;
  readonly title: string;
  /** The command's combinations (`Mod+Shift+E`); the menu shows the first it can. */
  readonly keys: readonly string[];
  /** False when the command cannot run now: the item is greyed out, as a Mac app's are (A526). */
  readonly enabled?: boolean;
  /** A checkbox item, ticked or not (T46: View → Keep on top, A720). Absent: a plain item. */
  readonly checked?: boolean;
}

/** A top-level menu, its items in groups (separators between groups). */
export interface DesktopMenu {
  readonly label: string;
  readonly groups: ReadonlyArray<readonly DesktopMenuItem[]>;
}

export interface MenuCommandEvent {
  readonly id: string;
  /** The menu took the item's shortcut itself (the page may not have seen the key). */
  readonly accelerator: string | null;
}

export interface ClipboardWrite {
  readonly text: string;
  readonly html?: string;
  readonly markdown?: string;
}

export interface CaptureHotkey {
  readonly accelerator: string;
  /** False when another app holds it (the hotkey then does nothing). */
  readonly registered: boolean;
  /** False on a Mac, where another app may take the keys although registering worked. */
  readonly certain: boolean;
}

export interface DesktopTheme {
  readonly light: string;
  readonly dark: string;
  readonly mode: 'light' | 'dark' | 'system';
}

/** A main or note window's own state in the Mac app (T46, T47). */
export interface MacWindowState {
  /** Pinned above other apps' windows (A720). */
  readonly keepOnTop: boolean;
  /** In full screen: the traffic lights hide, and so does the room left for them (A722). */
  readonly fullScreen: boolean;
}

/**
 * The Mac's window behaviours (T46, T47; A720–A725): keep on top and the compact title bar, in
 * main and note windows only. Absent in a browser and the capture window.
 */
export interface MacWindow {
  /**
   * How this window opened: `compact`, the traffic lights in the app's own first row (A722),
   * or `native`, macOS's title bar (the setting turned off, A724).
   */
  readonly titleBar: 'compact' | 'native';
  state(): Promise<MacWindowState | null>;
  onState(listener: (state: MacWindowState) => void): () => void;
  /** Pins or unpins this window; answers its state after. */
  setKeepOnTop(keepOnTop: boolean): Promise<MacWindowState | null>;
  /**
   * Settings → Appearance → Compact title bar (A724), only just after a key press or click: the
   * app asks first, stores every window's notes, then reopens the windows. Answers whether it
   * is on now, and whether the windows reopen (not when a window could not store its notes:
   * the app says so in a dialog).
   */
  setCompactTitleBar(
    compact: boolean,
  ): Promise<{ readonly compact: boolean; readonly reopened: boolean } | null>;
}

/** A Quick Access note as the menu bar icon's menu lists it (T51, A946): '' for no title. */
export interface MenuBarPin {
  readonly id: string;
  readonly title: string;
}

/**
 * The menu bar icon (T51 item 17, A945): this Mac's own preference, off by default, and the Quick
 * Access notes its menu lists. Main and note windows on a Mac only; `setQuickAccess` in the main
 * window only. Absent in a browser.
 */
export interface MenuBar {
  /** Whether the icon shows; null when main refuses to say. */
  shown(): Promise<boolean | null>;
  /** Shows or hides it, only just after a key press or click; answers whether it shows now. */
  setShown(shown: boolean): Promise<boolean | null>;
  /** The Quick Access notes the menu lists, in pin order (A946). */
  setQuickAccess?(pins: readonly MenuBarPin[]): void;
}

/** A note a sync would delete for good, as main names it from the branch (A855). */
export interface GitPendingPurge {
  readonly id: string;
  /** Its title at head ('' for none). */
  readonly title: string;
  /** Confirmed on this Mac once already; false: never, so it cannot be confirmed again. */
  readonly confirmedBefore: boolean;
}

/** A git notebook on this Mac, as main lists it: never its token (T50, A856). */
export interface GitNotebookInfo {
  /** This Mac's id for its clone. */
  readonly localId: string;
  /** The notebook's id (`.penmoss/notebook.json`): its store is `penmoss-git-<id>`. */
  readonly notebookId: string;
  /**
   * The salt of its derived ids when `notebook.json` names one (`''` for the notebook imported
   * from the personal workspace, A1021); absent: the notebook's id.
   */
  readonly salt?: string;
  readonly name: string;
  /**
   * Renamed on this Mac and not yet in `notebook.json` (Ryan's review of PR #192): the engine's
   * window writes it at its next sync. Null or absent: none.
   */
  readonly pendingName?: string | null;
  /** This Mac makes the notebook: the target held none when it was added. */
  readonly create: boolean;
  readonly remote: string;
  /** `github.com/owner/repo`, or the host and path. */
  readonly repository: string;
  /** The host as the remote names it: an SSH alias stays the alias. */
  readonly host: string;
  /** The host's real name (A1565): an SSH alias resolved as SSH resolves it. Absent: `host`. */
  readonly webHost?: string;
  readonly branch: string;
  readonly dir: string;
  readonly pushDelayS: number;
  readonly pullEveryMin: number;
  readonly sign: boolean;
  /** This notebook's own commit name and email (#170 F6), or null for git's. */
  readonly author: { readonly name: string; readonly email: string } | null;
  /**
   * Who it commits as without its own (PEN-399): its GitHub account's no-reply address once the
   * Mac knows the account; null (or absent, from an older main) for git's own.
   */
  readonly github?: { readonly name: string; readonly email: string } | null;
  readonly hasToken: boolean;
  /** The GitHub account whose token it keeps: the one it was added with (PEN-311 item 6). */
  readonly account?: string | null;
  /** The host ignored the partial-clone filter: the clone holds every file (A824). */
  readonly filterIgnored: boolean;
}

/** A refusal from the main process, shown as it is (A824: with the host's own words). */
interface GitRefusal {
  readonly code: string;
  readonly message: string;
  readonly hostMessage?: string;
}

export type GitAnswer<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: GitRefusal };

export type GitAddResult =
  | { readonly kind: 'added'; readonly notebook: GitNotebookInfo; readonly created: boolean }
  | { readonly kind: 'needs-name' };

/**
 * Git notebooks (T50 G3, G5; A853–A857): main runs git and keeps each notebook's token; the page
 * runs the engine. Main and note windows only.
 */
export interface DesktopGit {
  list(): Promise<GitNotebookInfo[]>;
  add(input: {
    readonly remote: string;
    readonly branch: string;
    readonly dir: string;
    readonly name?: string;
    /**
     * Picked through Penmoss's GitHub sign-in (T82, A1171): main gives the notebook that token,
     * for a github.com address over HTTPS.
     */
    readonly githubSignIn?: boolean;
    /** Which of Penmoss's accounts' token it gets (A1617); the first with none. */
    readonly githubAccount?: GitHubAccountChoice;
  }): Promise<GitAnswer<GitAddResult> | null>;
  /**
   * Asks the Mac's owner first (Touch ID); only just after a key press or click. `unpushed`:
   * how many notes have changes not pushed (null: not known), which the owner check names.
   */
  remove(
    localId: string,
    unpushed: number | null,
  ): Promise<GitAnswer<{ readonly notebookId: string }> | null>;
  update(
    localId: string,
    patch: {
      readonly pushDelayS?: number;
      readonly pullEveryMin?: number;
      readonly sign?: boolean;
      readonly tokenUser?: string | null;
      /** This notebook's own commit identity; null goes back to git's (#170 F6). */
      readonly author?: { readonly name: string; readonly email: string } | null;
      /** Rename (after a gesture): written to `notebook.json` at the next sync, on every device. */
      readonly name?: string;
      /** The name a sync found in `notebook.json` (another device's rename, or this one landing). */
      readonly branchName?: string;
    },
  ): Promise<GitAnswer<GitNotebookInfo> | null>;
  /** Written only: the token never comes back (A857). Null forgets it. */
  setToken(localId: string, token: string | null): Promise<GitAnswer<null> | null>;
  /**
   * Delete for good of one note asks the Mac's owner first (D34, A828); main then lets a commit
   * delete that note for good, and no other, for 10 minutes (A855). A list confirms again, in one
   * check, those of its notes not deleted on the branch yet whose confirmation ran out; main
   * refuses the whole list if any note in it was never confirmed on this Mac.
   */
  purgeCheck(localId: string, noteId: string | readonly string[]): Promise<GitAnswer<null> | null>;
  /**
   * History's restore or revert asks the Mac's owner first, naming the note from the branch, as
   * Android's does (A877, A901). Nothing is recorded: the page waits for the answer.
   */
  restoreCheck(localId: string, noteId: string, revert: boolean): Promise<GitAnswer<null> | null>;
  /**
   * What confirming Delete for good again would take, named by main from the branch (A855);
   * `also` adds notes by id (listed unless deleted for good on the branch).
   */
  purgesToConfirm(
    localId: string,
    also?: readonly string[],
  ): Promise<GitAnswer<readonly GitPendingPurge[]> | null>;
  writerSecret(localId: string, value?: string): Promise<GitAnswer<string | null> | null>;
  /**
   * Where a host keeps the writer's record too (PEN-201, A1709): a browser's page keeps nothing
   * of its own between visits, so the relay keeps its writer, which each visit resumes. `label`
   * names the writer in History ("Chrome on Windows"). The Mac keeps them in the profile.
   */
  readonly writers?: {
    readonly label: string;
    resume(localId: string): Promise<WriterRecord | null>;
    keep(localId: string, record: WriterRecord): Promise<void>;
  };
  /** One transport call for the engine (A836): main checks its arguments first. */
  op(localId: string, op: string, args: readonly unknown[]): Promise<GitAnswer<unknown> | null>;
  /** Stops every git of the notebook now (a sync out of time, A852); resolves once stopped. */
  cancel(localId: string): Promise<unknown>;
  identity(): Promise<{ readonly name: string; readonly email: string } | null>;
  /** The list changed (added, removed, a token set): read it again. */
  onChange(listener: () => void): () => void;
  /** Agents connected to this notebook on this Mac: their clones in `~/.penmoss` (T54, A993). */
  agents(localId: string): Promise<GitAnswer<readonly LocalAgentInfo[]> | null>;
  /**
   * Removes an agent's clone; refuses `unsynced_changes` when it has changes not pushed. `force`
   * loses them, after Touch ID. Only just after a click.
   */
  disconnectAgent(name: string, force: boolean): Promise<GitAnswer<null> | null>;
  /** The `penmoss` command on this Mac (A992). */
  cli(): Promise<CliInfo | null>;
  /** Writes `~/.local/bin/penmoss`; never over another program's. Only just after a click. */
  installCli(): Promise<GitAnswer<CliInfo> | null>;
  removeCli(): Promise<GitAnswer<CliInfo> | null>;
  /** Browsing GitHub in Add a Git Notebook (T81, A1165): main answers the main window only. */
  readonly github: DesktopGitHubBrowse;
}

/** A plugin call's answer (PEN-296 T9): a public repository needs no sign-in, so no `via`. */
export type GitHubPluginAnswer<T> = BrowseResult<T>;
export type { PluginOrigin };

/** Which sign-in a browse call used: git's own, or Penmoss's (T82). */
export type GitHubVia = 'git' | 'penmoss';

/** One of Penmoss's GitHub accounts, by login; null for one GitHub never named (A1617). */
export type GitHubAccountChoice = string | null;

export type GitHubAnswer<T> =
  | { readonly ok: true; readonly value: T; readonly via: GitHubVia }
  | { readonly ok: false; readonly error: BrowseError };

/**
 * GitHub as Add a Git Notebook browses it (T81): main asks git for its credential on each call
 * and the page never sees it. Null from a window that may not browse.
 */
export interface DesktopGitHubBrowse {
  /**
   * `account` is one of Penmoss's GitHub accounts, by login (A1617); left out, main uses git's
   * sign-in, else the first account.
   */
  repos(account?: GitHubAccountChoice): Promise<GitHubAnswer<RepoList> | null>;
  folders(
    fullName: string,
    branch: string,
    account?: GitHubAccountChoice,
  ): Promise<GitHubAnswer<RepoFolders> | null>;
  /** A repository's branches for Pick Branch (A1621): the default first, then by name. */
  branches(
    fullName: string,
    defaultBranch: string,
    account?: GitHubAccountChoice,
  ): Promise<GitHubAnswer<readonly string[]> | null>;
  owners(account?: GitHubAccountChoice): Promise<GitHubAnswer<readonly GitHubOwner[]> | null>;
  /** Makes an empty private repository; only just after a click. */
  create(
    owner: GitHubOwner,
    name: string,
    account?: GitHubAccountChoice,
  ): Promise<GitHubAnswer<GitHubRepo> | null>;
  /** Whose git's own GitHub sign-in is; null when git has none (A1617). */
  gitLogin?(): Promise<string | null>;
  /**
   * What a repository (`owner/name` or its address) offers as a plugin now: its latest release,
   * else its default branch's head (Check for Updates, PEN-296 T9).
   */
  pluginLatest?(
    repo: string,
    account?: GitHubAccountChoice,
  ): Promise<GitHubPluginAnswer<PluginOrigin> | null>;
  /** A repository's plugin, downloaded (Install from GitHub, PEN-296 T9); at most 20 MB. */
  plugin?(
    repo: string,
    account?: GitHubAccountChoice,
  ): Promise<GitHubPluginAnswer<FetchedPlugin> | null>;
  /** Sign in with GitHub (T82, A1170). */
  readonly signIn: DesktopGitHubSignIn;
}

/** What the page may know of a sign-in (A1170): never the device code or the token. */
export type GitHubSignInState =
  | { readonly state: 'idle' }
  | {
      readonly state: 'waiting';
      /** The code to enter on GitHub, `WDJB-MJHT`. */
      readonly userCode: string;
      readonly verificationUri: string;
      readonly expiresAt: number;
    }
  | { readonly state: 'signed-in'; readonly login: string | null }
  | { readonly state: 'denied' }
  | { readonly state: 'expired' }
  | { readonly state: 'cancelled' }
  | { readonly state: 'failed'; readonly message: string };

/** GitHub's device sign-in for Penmoss's OAuth app, run in main (T82). */
export interface DesktopGitHubSignIn {
  /** `available` is false in a build without Penmoss's OAuth app: then no Sign in button. */
  status(): Promise<{
    readonly available: boolean;
    readonly state: GitHubSignInState;
    /** The account Penmoss's GitHub token is for, when one is kept. */
    readonly login: string | null;
  } | null>;
  /** Asks GitHub for a code and opens github.com/login/device; only just after a click. */
  start(): Promise<GitHubSignInState | GitAnswer<never> | null>;
  cancel(): Promise<unknown>;
  onChange(listener: (state: GitHubSignInState) => void): () => void;
}

/** How to give an agent an MCP server: Claude Code's commands and Codex's lines. */
export interface AgentServerInfo {
  /** The MCP server's name in the agent's configuration. */
  readonly server: string;
  /** `claude mcp add …`, for a terminal. */
  readonly claude: string;
  /** The same with `--channel`: it also brings the comments sent to this session (T60, A1073). */
  readonly claudeChannel: string;
  /** `claude --dangerously-load-development-channels server:<server>`, to start Claude Code. */
  readonly claudeLaunch: string;
  /** The lines for Codex's `~/.codex/config.toml`. */
  readonly codex: string;
}

/** An agent connected to a git notebook on this Mac, and how to give it the MCP server (A993). */
export interface LocalAgentInfo {
  /** Its clone's name: `penmoss … --notebook <name>`. */
  readonly name: string;
  readonly label: string;
  /** The app made it by itself, for every agent on this Mac (D52): it goes with the notebook. */
  readonly automatic?: boolean;
  /** The MCP server's name in the agent's configuration. */
  readonly server: string;
  /** `claude mcp add …`, for a terminal. */
  readonly claude: string;
  /** The same with `--channel`: it also brings the comments sent to this agent (T60, A1073). */
  readonly claudeChannel: string;
  /** `claude --dangerously-load-development-channels server:<server>`, to start Claude Code. */
  readonly claudeLaunch: string;
  /** The lines for Codex's `~/.codex/config.toml`. */
  readonly codex: string;
}

/** The `penmoss` command the app writes (A992). */
export interface CliInfo {
  readonly path: string;
  /** `stale`: the app's script, for another copy of the app; `other`: not the app's. */
  readonly state: 'installed' | 'stale' | 'missing' | 'other';
  /** Whether a terminal's PATH has its folder; null when not known. */
  readonly onPath: boolean | null;
  readonly pathLine: string;
  readonly profile: string;
  /** The app's binary with the switch: runs the CLI without the script. */
  readonly direct: string;
  /** The one MCP server for every notebook (PEN-155): `penmoss mcp`. Absent from older mains. */
  readonly server?: AgentServerInfo;
}

/** What a plugin frame may reach, for `frames.sign` (the signer adds its time and nonce). */
export interface DesktopFrameRequest {
  readonly kind: 'plugin' | 'page';
  readonly network: readonly string[];
  readonly frames: boolean;
  /** A shipped plugin's folder on the app's origin, its files loaded by URL (P11). */
  readonly assets?: string;
}

interface DesktopFrames {
  sign(
    request: DesktopFrameRequest,
  ): Promise<{ readonly url: string; readonly token: string } | null>;
}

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

/** One AI provider this Mac offers (PEN-161), as Settings' AI Provider menu lists it. */
export interface DesktopAiProvider {
  /** `anthropic`, `claude-code`: what `ai.provider` holds. */
  readonly id: string;
  /** `Anthropic (API Key)`, `Claude Code on This Mac`. */
  readonly label: string;
  /** How it signs in: a key typed in Settings, or a program's own sign-in on this Mac. */
  readonly signIn: 'key' | 'cli';
  readonly models: readonly { readonly id: string; readonly label: string }[];
}

/** What each provider's sign-in looks like now. The key itself is never sent to a page. */
export interface DesktopAiStatus {
  readonly providers: readonly DesktopAiProvider[];
  /** The Anthropic key: kept or not, and what Anthropic last said of it. */
  readonly anthropic: {
    readonly saved: boolean;
    readonly problem: string | null;
    readonly keychain: boolean;
  };
  /** Claude Code on this Mac: `ready` (found and signed in), `signed-out`, `missing`. */
  readonly claudeCode: {
    readonly state: 'ready' | 'signed-out' | 'missing' | 'unknown';
    readonly version: string | null;
  };
  /** The first run asked "Describe Notes for Agents?" on this Mac already. */
  readonly asked: boolean;
}

/** A describe call's answer: the model's text, or why there is none, in plain words. */
export type DesktopAiAnswer =
  | { readonly ok: true; readonly text: string }
  | {
      readonly ok: false;
      /** `no-provider`, `no-key`, `refused`, `offline`, `rate-limited`, `timeout`, `failed`. */
      readonly code: string;
      readonly message: string;
    };

interface DesktopAi {
  status(): Promise<DesktopAiStatus | null>;
  /** Checks the key with Anthropic and keeps it sealed (after a key press or click only). */
  saveKey(
    key: string,
  ): Promise<
    | { readonly ok: true; readonly status: DesktopAiStatus }
    | { readonly ok: false; readonly message: string }
    | null
  >;
  removeKey(): Promise<{ readonly ok: true; readonly status: DesktopAiStatus } | null>;
  /** The first run asked its question: it is not asked again on this Mac. */
  asked(): Promise<DesktopAiStatus | null>;
  /** Asks the provider whether it works: the kept key, or Claude Code's sign-in. */
  test(provider: string): Promise<{ readonly ok: boolean; readonly message: string } | null>;
  /** Sends `prompt` to `provider`'s `model` and answers its text. */
  describe(provider: string, model: string, prompt: string): Promise<DesktopAiAnswer | null>;
  onChange(listener: () => void): () => void;
}

/** What filing feedback answered (core's `FeedbackAnswer`). */
export interface DesktopFeedbackAnswer {
  readonly status: number;
  readonly body:
    | { readonly issue: { readonly number: number; readonly url: string } }
    | { readonly error: { readonly code: string; readonly message: string } };
  readonly retryAfter?: number;
}

/** One GitHub account kept on this Mac (A1617). */
export interface DesktopGitHubAccount {
  readonly login: string | null;
  /** The first: Send Feedback files with it. */
  readonly primary: boolean;
  readonly signedIn: boolean;
  readonly problem: string | null;
}

export interface DesktopGitHubTokenStatus {
  /** Every account kept, the first first (A1617); a Mac from before lists its one account. */
  readonly accounts?: readonly DesktopGitHubAccount[];
  readonly saved: boolean;
  readonly login: string | null;
  readonly problem: string | null;
  readonly keychain: boolean;
  /** From Sign in with GitHub (T82), not pasted. */
  readonly signedIn: boolean;
}

export interface DesktopGitHubToken {
  status(): Promise<DesktopGitHubTokenStatus | null>;
  /** After a key press or click only. */
  save(
    token: string,
  ): Promise<
    | { readonly ok: true; readonly status: DesktopGitHubTokenStatus; readonly note: string | null }
    | { readonly ok: false; readonly message: string }
    | null
  >;
  /** Forgets one account (A1617); the first with no `login`. */
  remove(
    login?: string | null,
  ): Promise<
    | { readonly ok: true; readonly status: DesktopGitHubTokenStatus }
    | { readonly ok: false; readonly message: string }
    | null
  >;
  /** Makes an account the first, Send Feedback's (A1617). */
  makePrimary?(
    login: string,
  ): Promise<
    | { readonly ok: true; readonly status: DesktopGitHubTokenStatus }
    | { readonly ok: false; readonly message: string }
    | null
  >;
  onChange(listener: () => void): () => void;
}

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

/** Where the embedding service is (T76, A1158): Settings → Semantic Search shows it. */
type DesktopMeaningState =
  | 'off'
  | 'absent'
  | 'downloading'
  | 'opening'
  | 'indexing'
  | 'ready'
  | 'failed'
  | 'starting'
  | 'restarting'
  | 'stopped';

export interface DesktopMeaningStatus {
  readonly state: DesktopMeaningState;
  /** Which start of the service this is: a new one has none of the notes sent before. */
  readonly generation: number;
  readonly enabled: boolean;
  readonly model?: string;
  /** The model's bytes on this Mac, of `totalBytes`; `received` while downloading. */
  readonly modelBytes?: number;
  readonly totalBytes?: number;
  readonly received?: number;
  readonly license?: { readonly name: string; readonly url: string };
  /** Notes with vectors, of the notes sent. */
  readonly indexed: number;
  readonly total: number;
  /** The bytes this Mac's index (the vectors) takes on disk (A1595). */
  readonly indexBytes?: number;
  /** Another copy of the app holds the indexing lease (A1350): this one only searches. */
  readonly leaseElsewhere?: boolean;
  readonly error?: string;
}

/** A note as the page sends it: sections only when the service asked for them. */
export interface DesktopMeaningNote {
  readonly id: string;
  readonly version: string | number;
  readonly title?: string;
  readonly sections?: ReadonlyArray<{
    readonly heading: string | null;
    readonly path: readonly string[];
    readonly text: string;
  }>;
}

export interface DesktopMeaningHit {
  readonly id: string;
  readonly score: number;
  readonly heading: string | null;
  readonly preview: string;
}

export interface DesktopMeaning {
  /** Null where the service does not run. */
  status(): Promise<DesktopMeaningStatus | null>;
  /** Every note of one notebook with its version: answers the ids to send with sections. */
  update(notebookId: string, notes: readonly DesktopMeaningNote[]): Promise<string[]>;
  close(notebookId: string): Promise<void>;
  /** Meaning's hits and its floor (A1155), or null: then search by words alone. */
  search(
    notebookId: string,
    query: string,
    options?: { readonly limit?: number; readonly ids?: readonly string[] },
  ): Promise<{ readonly floor: number; readonly hits: DesktopMeaningHit[] } | null>;
  /** After a key press or click only, main window only (null otherwise; A1158). */
  setEnabled(on: boolean): Promise<DesktopMeaningStatus | null>;
  /**
   * Delete Model… (A1566): off, then the downloaded model and its vectors deleted from this Mac.
   * After a click, main window only (null otherwise).
   */
  removeModel(): Promise<DesktopMeaningStatus | null>;
  /**
   * Recreate Index… (on) and Delete Index… (off) (A1595): this Mac's vectors deleted, the model
   * kept; on, the notes are indexed again. After a click, main window only (null otherwise).
   */
  removeIndex(): Promise<DesktopMeaningStatus | null>;
  onChange(listener: (status: DesktopMeaningStatus) => void): () => void;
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

/**
 * The note and folder a session detail event names (PEN-177), by their real ids: main swaps them
 * for refs (a keyed hash) before it checks and stores the event, and they go no further.
 */
export interface PageEventRefs {
  readonly note?: string | undefined;
  readonly folder?: string | undefined;
}

/** What the page records: main stamps the session, `seq`, the client fields and the state. */
export interface PageEvent {
  readonly kind: EventKind;
  readonly name: string;
  readonly props?: Props;
  readonly at: number;
  readonly sizeClass?: SizeClass;
  readonly refs?: PageEventRefs;
}

/** Usage analytics' state as Settings → Privacy shows it (PEN-137). */
export interface DesktopAnalyticsStatus {
  /** null until the person answers. */
  readonly consent: ConsentAnswer | null;
  /** Whether to ask now: no answer, and this install has a notebook (first run or update). */
  readonly ask: boolean;
  readonly install: string;
  readonly sharingSince: number | null;
  readonly counts: Readonly<Record<StateName, number>>;
  readonly limits: Limits;
  /** The events' and the logs' size on disk, in bytes. */
  readonly logBytes: number;
  /** The exact body of the last batch sent, or null. */
  readonly lastBatch: string | null;
  /** DO_NOT_TRACK or PENMOSS_ANALYTICS=off in main's environment. */
  readonly optedOut: boolean;
}

/** What lowering limits would delete now. */
export interface LimitsPreview {
  readonly events: number;
  readonly logBytes: number;
}

/** The logs a bug report attaches, after scrub #2. */
export interface ReportLogs {
  readonly lines: readonly string[];
  readonly bytes: number;
}

export interface DesktopAnalytics {
  /** Records events (fire and forget; main checks each against the catalogue). */
  record(events: readonly PageEvent[]): void;
  /** A line for the log file from the page (console.warn/error, the error ring); rate-limited. */
  log(level: 'warn' | 'error', message: string): void;
  status(): Promise<DesktopAnalyticsStatus>;
  onChange(listener: (status: DesktopAnalyticsStatus) => void): () => void;
  /** The consent question's answer (first run, or the one-time dialog). */
  answer(consent: ConsentAnswer): Promise<DesktopAnalyticsStatus>;
  /** Settings → Privacy's switch. */
  setSharing(on: boolean): Promise<DesktopAnalyticsStatus>;
  resetId(): Promise<DesktopAnalyticsStatus>;
  /** Delete My Shared Data, after the confirmation: then a new ID. */
  forget(): Promise<ForgetResult>;
  page(query: PageQuery): Promise<Page>;
  /** What setting `changes` would delete now (nothing is changed). */
  preview(changes: Partial<Record<LimitKey, number>>): Promise<LimitsPreview>;
  /** Saves `changes` (null: Reset to Defaults) and prunes at once. */
  setLimits(changes: Partial<Record<LimitKey, number>> | null): Promise<DesktopAnalyticsStatus>;
  /** Reveals the log file in Finder. */
  showLogFile(): Promise<boolean>;
  /** The logs for a bug report, with `names` (note titles, folders, tags…) scrubbed too. */
  reportLogs(names: readonly string[]): Promise<ReportLogs>;
}

/** A page's file as it crosses to its folder and back (PEN-334): null bytes, removed. */
export type PageFolderChange = readonly [path: string, bytes: Uint8Array | null];

/** A page's folder, opened: where it is, and what was saved there while Penmoss was closed. */
export interface PageFolderOpened {
  readonly path: string;
  readonly changes: readonly PageFolderChange[];
}

/** What opens a page's folder: Finder, VS Code, or TextEdit (its entry file). */
export type PageFolderApp = 'finder' | 'vscode' | 'textedit';

/** What this Mac has: VS Code, and the terminals Launch Claude Code can start (PEN-333). */
export interface PageFolderApps {
  readonly vscode: boolean;
  readonly terminals: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

/** One macOS browser's native messaging host connection state (PEN-256, A1910). */
interface BrowserExtensionConnection {
  readonly id: string;
  readonly name: string;
  readonly kind: 'chromium' | 'firefox';
  readonly installed: boolean;
  readonly connected: boolean;
  readonly stale: boolean;
  readonly manifestPath: string;
}

export interface ExtensionHostStatus {
  readonly wrapperPath: string;
  readonly wrapperState: 'installed' | 'stale' | 'missing';
  readonly browsers: readonly BrowserExtensionConnection[];
}

interface DesktopExtensionHost {
  status(): Promise<ExtensionHostStatus | null>;
  connect(): Promise<ExtensionHostStatus | null>;
  disconnect(): Promise<ExtensionHostStatus | null>;
}
