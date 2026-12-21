/**
 * GitHub's IPC: browsing it in Add a Git Notebook (T81, A1165), Sign in with GitHub (T82,
 * A1170) and the person's own token (T57, A1012), which is never sent back to a page. The main
 * window only, but for the token's status.
 */
import type { GitHubBrowseHost } from '../github-browse-host';
import type { DeviceSignIn } from '../github-device-sign-in';
import type { GitHubToken } from '../github-token';
import type { IpcHandlers } from '../ipc';

export interface GitHubIpcDeps {
  readonly githubBrowse: Pick<
    GitHubBrowseHost,
    'repos' | 'folders' | 'branches' | 'owners' | 'create' | 'gitLogin' | 'pluginLatest' | 'plugin'
  >;
  readonly githubSignIn: Pick<DeviceSignIn, 'available' | 'state' | 'start' | 'cancel'>;
  readonly githubToken: Pick<GitHubToken, 'status' | 'save' | 'remove' | 'makePrimary'>;
}

export function registerGitHubIpc(ipc: IpcHandlers, deps: GitHubIpcDeps): void {
  // `account` picks one of Penmoss's accounts (A1617); without it, git's sign-in, else the first.
  ipc.handle('gitGithubRepos', (_call, account) => deps.githubBrowse.repos(account));
  ipc.handle('gitGithubFolders', (_call, fullName, branch, account) =>
    deps.githubBrowse.folders(fullName, branch, account),
  );
  ipc.handle('gitGithubBranches', (_call, fullName, defaultBranch, account) =>
    deps.githubBrowse.branches(fullName, defaultBranch, account),
  );
  ipc.handle('gitGithubOwners', (_call, account) => deps.githubBrowse.owners(account));
  ipc.handle('gitGithubCreate', (_call, owner, name, account) =>
    deps.githubBrowse.create(owner, name, account),
  );
  ipc.handle('gitGithubGitLogin', () => deps.githubBrowse.gitLogin());
  // Install from GitHub and Check for Updates (PEN-296 T9): the plugin's files, never the token.
  ipc.handle('gitGithubPluginLatest', (_call, repo, account) =>
    deps.githubBrowse.pluginLatest(repo, account),
  );
  ipc.handle('gitGithubPlugin', (_call, repo, account) => deps.githubBrowse.plugin(repo, account));
  // Starting a sign-in is the person's, after a click.
  ipc.handle('githubSignInStatus', async () => ({
    available: deps.githubSignIn.available,
    state: deps.githubSignIn.state(),
    login: (await deps.githubToken.status()).login,
  }));
  ipc.handle('githubSignInStart', () => deps.githubSignIn.start());
  ipc.handle('githubSignInCancel', () => {
    deps.githubSignIn.cancel();
    return null;
  });
  // What the token is is never sent back; saving and removing it are the person's, after a
  // click or key press in Settings.
  ipc.handle('githubTokenStatus', () => deps.githubToken.status());
  ipc.handle('githubTokenSave', (_call, token) => deps.githubToken.save(token));
  ipc.handle('githubTokenRemove', async (_call, login) => ({
    ok: true,
    status: await deps.githubToken.remove(
      typeof login === 'string' || login === null ? login : undefined,
    ),
  }));
  ipc.handle('githubTokenMakePrimary', async (_call, login) => ({
    ok: true,
    status: await deps.githubToken.makePrimary(login),
  }));
}
