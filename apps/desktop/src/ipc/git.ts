/**
 * Git notebooks' IPC (T50, A853–A857): main and note windows only; main checks every argument.
 * Listed to the capture window too, which files captures in the Journal notebook (A827).
 */
import type { IpcMainInvokeEvent } from 'electron';
import type { GitNotebooks, GitNotebookView } from '../git-notebooks';
import type { GitHubToken } from '../github-token';
import type { IpcHandlers } from '../ipc';
import { NEEDS_A_PERSON } from '../ipc-contract';
import type { SettingRecorder } from '../setting-events';

export interface GitIpcDeps {
  readonly gitNotebooks: Pick<
    GitNotebooks,
    | 'list'
    | 'add'
    | 'remove'
    | 'update'
    | 'setToken'
    | 'purgeCheck'
    | 'restoreCheck'
    | 'purgesToConfirm'
    | 'writerSecret'
    | 'op'
    | 'cancel'
    | 'identity'
    | 'forAgents'
  >;
  readonly githubToken: Pick<GitHubToken, 'logins' | 'token'>;
  /** The call came from the main window's page (Settings' Add, T54). */
  readonly fromMainWindow: (event: IpcMainInvokeEvent) => boolean;
  readonly recordSetting: SettingRecorder;
}

/** Add Notebook's account (A1617): a login, null for one GitHub never named, else none. */
function accountIn(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === 'string' && value.length > 0 && value.length <= 100 ? value : undefined;
}

export function registerGitIpc(ipc: IpcHandlers, deps: GitIpcDeps): void {
  ipc.handle('gitList', async () => withAccounts(deps, await deps.gitNotebooks.list()));
  ipc.handle('gitAdd', async ({ event }, input) => {
    if (typeof input !== 'object' || input === null) return null;
    const fields = input as Record<string, unknown>;
    // A repository picked through Penmoss's sign-in gets its token (A1171): from the main
    // window's Add, and only for a github.com address over HTTPS.
    const signedIn =
      fields['githubSignIn'] === true &&
      deps.fromMainWindow(event) &&
      typeof fields['remote'] === 'string' &&
      fields['remote'].startsWith('https://github.com/');
    return deps.gitNotebooks.add({
      remote: fields['remote'],
      branch: fields['branch'],
      dir: fields['dir'],
      name: fields['name'],
      // The account picked in Add Notebook (A1617); the first when none was.
      token: signedIn ? await deps.githubToken.token(accountIn(fields['githubAccount'])) : null,
    });
  });
  ipc.handle('gitRemove', (_call, localId, unpushed) =>
    deps.gitNotebooks.remove(localId, unpushed),
  );
  ipc.handle('gitUpdate', async ({ gesture }, localId, patch) => {
    // Who commits is the person's to set (#174 review), and so is the notebook's name on every
    // device (Rename, Ryan's review of PR #192): after a click or a key press in the app.
    const personal =
      typeof patch === 'object' && patch !== null && ('author' in patch || 'name' in patch);
    if (personal && !gesture) return NEEDS_A_PERSON;
    const answer = await deps.gitNotebooks.update(localId, patch);
    // Push After, Pull Every and Sign Commits, once written (PEN-175): only these three, as
    // the notebook now has them; a rename, a branch or an identity records nothing.
    if (answer.ok && typeof patch === 'object' && patch !== null) {
      const asked = patch as Record<string, unknown>;
      const view = answer.value;
      if (asked['pushDelayS'] !== undefined) deps.recordSetting('git.pushAfter', view.pushDelayS);
      if (asked['pullEveryMin'] !== undefined) {
        deps.recordSetting('git.pullEvery', view.pullEveryMin);
      }
      if (asked['sign'] !== undefined) deps.recordSetting('git.signCommits', view.sign);
    }
    return answer;
  });
  ipc.handle('gitToken', (_call, localId, token) => deps.gitNotebooks.setToken(localId, token));
  ipc.handle('gitPurgeCheck', (_call, localId, noteId) =>
    deps.gitNotebooks.purgeCheck(localId, noteId),
  );
  ipc.handle('gitRestoreCheck', (_call, localId, noteId, revert) =>
    deps.gitNotebooks.restoreCheck(localId, noteId, revert),
  );
  ipc.handle('gitPurgesToConfirm', (_call, localId, also) =>
    deps.gitNotebooks.purgesToConfirm(localId, also ?? []),
  );
  ipc.handle('gitSecret', (_call, localId, value) =>
    deps.gitNotebooks.writerSecret(localId, value),
  );
  ipc.handle('gitOp', (_call, localId, op, args) => deps.gitNotebooks.op(localId, op, args));
  // Answered once main has stopped them, so the page counts a sync stopped only when it is.
  ipc.handle('gitCancel', (_call, localId) => {
    if (typeof localId === 'string') deps.gitNotebooks.cancel(localId);
    return null;
  });
  ipc.handle('gitIdentity', () => deps.gitNotebooks.identity());
}

/**
 * Each notebook's GitHub account (PEN-311 item 6): the one whose token it keeps, which it was
 * added with, so its Git tab says it syncs as that account rather than calling it a typed token.
 */
async function withAccounts(
  deps: Pick<GitIpcDeps, 'gitNotebooks' | 'githubToken'>,
  views: readonly GitNotebookView[],
): Promise<GitNotebookView[]> {
  if (!views.some((view) => view.hasToken)) return [...views];
  const accounts = new Map<string, string>();
  for (const login of await deps.githubToken.logins()) {
    const token = await deps.githubToken.token(login);
    if (token) accounts.set(token, login);
  }
  if (accounts.size === 0) return [...views];
  const own = new Map(
    (await deps.gitNotebooks.forAgents()).map(({ entry, token }) => [entry.localId, token]),
  );
  return views.map((view) => {
    const token = own.get(view.localId);
    const account = token ? accounts.get(token) : undefined;
    return account ? { ...view, account } : view;
  });
}
