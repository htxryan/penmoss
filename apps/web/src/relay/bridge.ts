/**
 * The relay's bridge for the app's Add Notebook (A1701): `window.penmossDesktop` as the Mac's
 * preload gives it, with only what Add Notebook uses (its git list and add, GitHub browsing, and
 * the GitHub accounts of Manage GitHub Accounts), each a call to the relay
 * (`apps/relay/src/add-bridge.ts`). The flow and its screens are the app's, unchanged.
 */
import {
  RELAY_HOST,
  type DesktopGitHubBrowse,
  type DesktopGitHubToken,
  type DesktopGitHubTokenStatus,
  type GitAddResult,
  type GitAnswer,
  type GitHubAnswer,
  type GitHubOwner,
  type GitHubPluginAnswer,
  type GitHubRepo,
  type GitNotebookInfo,
  type HostGitManage,
  type HostNotebookList,
  type PenmossDesktop,
  type PluginOrigin,
  type RelayNotebookInfo,
  type RepoFolders,
  type RepoList,
} from '@penmoss/host-api';
import { pluginFromWire, type WirePlugin } from '@penmoss/git-notebook/github-browse';
import type { GitSource, GitSyncStatus } from '../sources';

/** A served notebook as the relay lists it. */
export type RelayNotebook = RelayNotebookInfo;

/** One bridge call to the relay, with the page's form token; null when it fails. */
export type RelayCall = <T>(name: string, args: readonly unknown[]) => Promise<T | null>;

export function relayCall(
  csrf: string,
  http: typeof fetch = (input, init) => fetch(input, init),
): RelayCall {
  return async <T>(name: string, args: readonly unknown[]) => {
    try {
      const response = await http('/notebooks/add/call', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-penmoss-csrf': csrf },
        body: JSON.stringify({ name, args }),
      });
      const body = (await response.json().catch(() => null)) as {
        ok?: boolean;
        value?: T;
      } | null;
      return body?.ok ? (body.value ?? null) : null;
    } catch {
      return null;
    }
  };
}

/** The relay's notebook as the Mac's list has one. */
function notebookInfo(each: RelayNotebook): GitNotebookInfo {
  return {
    localId: each.notebookId,
    notebookId: each.notebookId,
    name: each.name,
    create: false,
    remote: each.remote,
    repository: each.repository,
    host: 'github.com',
    branch: each.branch,
    dir: each.dir,
    pushDelayS: 5,
    pullEveryMin: 0,
    sign: false,
    author: null,
    hasToken: each.hasToken,
    filterIgnored: false,
  };
}

/** `account` as the bridge passes it: left out for the App, else named. */
const as = (account: string | null | undefined) => (account === undefined ? [] : [account]);

/** `window.penmossDesktop` on the relay's Add Notebook page. */
export function relayDesktop(call: RelayCall): {
  readonly desktop: PenmossDesktop;
  readonly git: HostNotebookList;
  readonly gitManage: HostGitManage;
  readonly github: DesktopGitHubBrowse;
  /** The relay's notebooks with their sync state. */
  readonly notebooks: () => Promise<readonly RelayNotebook[]>;
} {
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };
  const accountListeners = new Set<() => void>();
  const accountsChanged = () => {
    for (const listener of accountListeners) listener();
  };
  const notebooks = async () => (await call<RelayNotebook[]>('list', [])) ?? [];
  const github: DesktopGitHubBrowse = {
    repos: (account) => call<GitHubAnswer<RepoList>>('repos', as(account)),
    folders: (fullName, branch, account) =>
      call<GitHubAnswer<RepoFolders>>('folders', [fullName, branch, ...as(account)]),
    branches: (fullName, defaultBranch, account) =>
      call<GitHubAnswer<readonly string[]>>('branches', [fullName, defaultBranch, ...as(account)]),
    owners: (account) => call<GitHubAnswer<readonly GitHubOwner[]>>('owners', as(account)),
    create: (owner, name, account) =>
      call<GitHubAnswer<GitHubRepo>>('create', [owner, name, ...as(account)]),
    gitLogin: () => call<string>('gitLogin', []),
    // Install from GitHub and Check for Updates (PEN-296 T9): the relay's App or an account.
    pluginLatest: (repo, account) =>
      call<GitHubPluginAnswer<PluginOrigin>>('pluginLatest', [repo, ...as(account)]),
    plugin: async (repo, account) => {
      const answer = await call<GitHubPluginAnswer<WirePlugin>>('plugin', [repo, ...as(account)]);
      return answer?.ok ? { ok: true, value: pluginFromWire(answer.value) } : answer;
    },
  };
  const git: HostNotebookList = {
    list: async () => (await notebooks()).map(notebookInfo),
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const gitManage: HostGitManage = {
    add: async (input) => {
      const answer = await call<
        | GitAnswer<{ kind: 'needs-name' }>
        | GitAnswer<{ kind: 'added'; notebook: RelayNotebook; created: boolean }>
      >('add', [input]);
      if (answer?.ok && answer.value.kind === 'added') {
        changed();
        const result: GitAddResult = {
          kind: 'added',
          created: answer.value.created,
          notebook: notebookInfo(answer.value.notebook),
        };
        return { ok: true, value: result };
      }
      return answer as GitAnswer<GitAddResult> | null;
    },
  };
  const githubToken: DesktopGitHubToken = {
    status: () => call<DesktopGitHubTokenStatus>('status', []),
    save: async (token) => {
      const answer = await call<
        | { ok: true; status: DesktopGitHubTokenStatus; note: string | null }
        | { ok: false; message: string }
      >('save', [token]);
      if (answer?.ok) accountsChanged();
      return answer;
    },
    remove: async (login) => {
      const answer = await call<{ ok: true; status: DesktopGitHubTokenStatus }>(
        'remove',
        as(login),
      );
      if (answer?.ok) accountsChanged();
      return answer;
    },
    onChange: (listener) => {
      accountListeners.add(listener);
      return () => accountListeners.delete(listener);
    },
  };
  return {
    desktop: {
      host: RELAY_HOST,
      version: '',
      window: 'main',
      git,
      gitManage,
      github,
      githubToken,
    },
    git,
    gitManage,
    github,
    notebooks,
  };
}

/** How often Setting Up asks the relay whether the first sync is done. */
const POLL_MS = 1500;

/**
 * A notebook as Add Notebook's Setting Up watches it: its first sync is the relay's, asked for
 * until it lands or fails. Nothing else of the app's notebook is used here.
 */
export function relaySource(notebooks: () => Promise<readonly RelayNotebook[]>) {
  return (info: GitNotebookInfo): GitSource => {
    const listeners = new Set<() => void>();
    let status = {
      phase: 'syncing',
      detail: null,
      hostMessage: null,
      code: null,
      lastSyncAt: null,
      nextRetryAt: null,
      pending: [],
    } as unknown as GitSyncStatus;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ask = async () => {
      const found = (await notebooks()).find((each) => each.notebookId === info.notebookId);
      const phase: GitSyncStatus['phase'] | null = found?.problem
        ? 'offline'
        : found?.syncedAt
          ? 'synced'
          : null;
      if (phase) {
        status = {
          ...status,
          phase,
          detail: found?.problem ?? null,
          lastSyncAt: found?.syncedAt ?? null,
        };
        for (const listener of listeners) listener();
      }
      if (phase !== 'synced') timer = setTimeout(() => void ask(), POLL_MS);
    };
    return {
      kind: 'git',
      id: info.notebookId,
      name: info.name,
      info,
      feed: {
        get status() {
          return status;
        },
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      syncNow: () => undefined,
      notes: { knows: () => false, list: () => [], onStored: () => () => undefined },
      start: () => void ask(),
      stop: () => {
        if (timer) clearTimeout(timer);
      },
      setInfo: () => undefined,
      storedElsewhere: () => Promise.resolve(),
    } as unknown as GitSource;
  };
}
