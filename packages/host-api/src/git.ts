/** Git notebooks, local agents and CLI host contracts (T50, T54). */
import type { WriterRecord } from '@penmoss/git-notebook';
import type { DesktopGitHubBrowse, GitHubAccountChoice } from './github';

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
