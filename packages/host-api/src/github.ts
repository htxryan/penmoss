/** GitHub browsing, device sign-in and personal token host contracts (T57, T81, T82). */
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
import type { GitAnswer } from './git';

export type {
  BrowseError,
  FetchedPlugin,
  GitHubOwner,
  GitHubRepo,
  PluginOrigin,
  RepoFolder,
  RepoFolders,
  RepoList,
} from '@penmoss/git-notebook/github-browse';

/** A plugin call's answer (PEN-296 T9): a public repository needs no sign-in, so no `via`. */
export type GitHubPluginAnswer<T> = BrowseResult<T>;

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
