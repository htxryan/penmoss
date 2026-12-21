/**
 * Shared Relay `/app/session`, extension token summary, and `/notebooks/add/call` bridge
 * contracts shared by `apps/relay`, `apps/web/src/relay`, and `apps/extension` (PEN-407 / T5).
 */
import type { WirePlugin } from '@penmoss/git-notebook/github-browse';
import type { GitAddInput, GitAddResult, GitAnswer, RelayNotebookInfo } from './git';
import type {
  DesktopGitHubTokenRemoveResult,
  DesktopGitHubTokenSaveResult,
  DesktopGitHubTokenStatus,
  GitHubAccountChoice,
  GitHubAnswer,
  GitHubOwner,
  GitHubPluginAnswer,
  GitHubRepo,
  PluginOrigin,
  RepoFolders,
  RepoList,
} from './github';

/** Is This Your Computer?'s answer (A1712), null until asked. */
type SessionMode = 'kept' | 'shared' | null;

/** Fields returned by `/app/session` for both cookie-backed browser tabs and bearer extensions. */
interface RelaySessionBase {
  readonly login: string;
  readonly relay: string;
  readonly version: string;
  readonly app: string | null;
  /** Whether the relay can draw a clip's page (Browser Rendering): Save Screenshot (PEN-213). */
  readonly screenshots?: boolean;
}

/** `/app/session` response for the relay's browser app (`/app`). */
export interface AppSession extends RelaySessionBase {
  readonly csrf: string;
  readonly mode: SessionMode;
}

/** `/app/session` response for a bearer-authenticated browser extension. */
export interface ExtensionAppSession extends RelaySessionBase {
  readonly mode: 'kept';
  readonly extensionId: string;
}

/** Public summary of a signed-in browser extension (never exposes token or hash). */
export interface ExtensionTokenSummary {
  readonly id: string;
  readonly extensionId: string;
  readonly label: string;
  readonly createdAt: number;
  readonly lastUsedAt: number;
}

/**
 * Contract implemented by `apps/relay`'s `AddBridge` for `/notebooks/add/call`, pinning the
 * server-side bridge to `@penmoss/host-api` types so browser and relay cannot drift (PEN-407).
 */
export interface RelayAddBridge {
  status(): DesktopGitHubTokenStatus;
  save(token: string): Promise<DesktopGitHubTokenSaveResult>;
  remove(login?: string | null): DesktopGitHubTokenRemoveResult;
  gitLogin(): string;
  repos(account?: GitHubAccountChoice): Promise<GitHubAnswer<RepoList>>;
  folders(
    fullName: string,
    branch: string,
    account?: GitHubAccountChoice,
  ): Promise<GitHubAnswer<RepoFolders>>;
  branches(
    fullName: string,
    defaultBranch: string,
    account?: GitHubAccountChoice,
  ): Promise<GitHubAnswer<readonly string[]>>;
  owners(account?: GitHubAccountChoice): Promise<GitHubAnswer<readonly GitHubOwner[]>>;
  create(
    owner: GitHubOwner,
    name: string,
    account?: GitHubAccountChoice,
  ): Promise<GitHubAnswer<GitHubRepo>>;
  list(): Promise<RelayNotebookInfo[]>;
  add(input: GitAddInput): Promise<GitAnswer<GitAddResult<RelayNotebookInfo>>>;
  pluginLatest(repo: unknown, account?: unknown): Promise<GitHubPluginAnswer<PluginOrigin>>;
  plugin(repo: unknown, account?: unknown): Promise<GitHubPluginAnswer<WirePlugin>>;
}
