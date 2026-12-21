import { describe, expect, it, vi } from 'vitest';
import { registerGitHubIpc } from '../../../src/ipc/github';
import { NEEDS_A_PERSON } from '../../../src/ipc-contract';
import { createIpcHarness } from '../ipc-test-kit';

describe('registerGitHubIpc', () => {
  const setup = () => {
    const harness = createIpcHarness();
    const githubBrowse = {
      repos: vi.fn(() =>
        Promise.resolve({ ok: true as const, value: { repos: [], truncated: false } }),
      ),
      folders: vi.fn(() =>
        Promise.resolve({ ok: true as const, value: { folders: [], truncated: false } }),
      ),
      branches: vi.fn(() => Promise.resolve({ ok: true as const, value: ['main'] })),
      owners: vi.fn(() => Promise.resolve({ ok: true as const, value: [] })),
      create: vi.fn(() => Promise.resolve({ ok: true as const, value: { fullName: 'a/b' } })),
      gitLogin: vi.fn(() => Promise.resolve('htxryan')),
      pluginLatest: vi.fn(() => Promise.resolve({ ok: true as const, value: { repo: 'a/b' } })),
      plugin: vi.fn(() => Promise.resolve({ ok: true as const, value: { files: {} } })),
    };
    const githubSignIn = {
      available: true,
      state: vi.fn(() => ({ phase: 'idle' as const })),
      start: vi.fn(() => Promise.resolve({ phase: 'waiting' as const })),
      cancel: vi.fn(),
    };
    const githubToken = {
      status: vi.fn(() => Promise.resolve({ hasToken: true, login: 'htxryan', accounts: [] })),
      save: vi.fn(() =>
        Promise.resolve({ ok: true as const, status: { hasToken: true }, note: null }),
      ),
      remove: vi.fn(() => Promise.resolve({ hasToken: false, login: null, accounts: [] })),
      makePrimary: vi.fn(() => Promise.resolve({ hasToken: true, login: 'other', accounts: [] })),
    };
    registerGitHubIpc(harness.ipc, {
      githubBrowse: githubBrowse as never,
      githubSignIn: githubSignIn as never,
      githubToken: githubToken as never,
    });
    return { harness, githubBrowse, githubSignIn, githubToken };
  };

  it('forwards browse, sign-in, and token operations and shapes status answers', async () => {
    const { harness, githubBrowse, githubSignIn, githubToken } = setup();
    await harness.invoke('gitGithubRepos', { caller: 'main' }, 'htxryan');
    await harness.invoke('gitGithubFolders', { caller: 'main' }, 'a/b', 'main', null);
    await harness.invoke('gitGithubBranches', { caller: 'main' }, 'a/b', 'main', undefined);
    await harness.invoke('gitGithubOwners', { caller: 'main' }, null);
    await harness.invoke(
      'gitGithubCreate',
      { caller: 'main', gesture: true },
      { login: 'a', kind: 'user' },
      'b',
      null,
    );
    await harness.invoke('gitGithubGitLogin', { caller: 'main' });
    await harness.invoke('gitGithubPluginLatest', { caller: 'main' }, 'a/b', null);
    await harness.invoke('gitGithubPlugin', { caller: 'main' }, 'a/b', null);

    expect(githubBrowse.repos).toHaveBeenCalledWith('htxryan');
    expect(githubBrowse.create).toHaveBeenCalledWith({ login: 'a', kind: 'user' }, 'b', null);
    expect(githubBrowse.plugin).toHaveBeenCalledWith('a/b', null);

    expect(await harness.invoke('githubSignInStatus', { caller: 'main' })).toEqual({
      available: true,
      state: { phase: 'idle' },
      login: 'htxryan',
    });
    await harness.invoke('githubSignInStart', { caller: 'main', gesture: true });
    expect(await harness.invoke('githubSignInCancel', { caller: 'main' })).toBeNull();
    expect(githubSignIn.start).toHaveBeenCalledOnce();
    expect(githubSignIn.cancel).toHaveBeenCalledOnce();

    await harness.invoke('githubTokenRemove', { caller: 'main', gesture: true }, 42);
    expect(githubToken.remove).toHaveBeenCalledWith(undefined);
    await harness.invoke('githubTokenRemove', { caller: 'main', gesture: true }, 'htxryan');
    expect(githubToken.remove).toHaveBeenCalledWith('htxryan');
    await harness.invoke('githubTokenMakePrimary', { caller: 'main', gesture: true }, 'other');
    expect(githubToken.makePrimary).toHaveBeenCalledWith('other');
  });

  it('refuses sign-in start and token writes without a gesture', async () => {
    const { harness, githubSignIn, githubToken } = setup();
    expect(await harness.invoke('githubSignInStart', { caller: 'main', gesture: false })).toEqual(
      NEEDS_A_PERSON,
    );
    expect(
      await harness.invoke('githubTokenSave', { caller: 'main', gesture: false }, 't'),
    ).toEqual({ ok: false, message: NEEDS_A_PERSON.error.message });
    expect(githubSignIn.start).not.toHaveBeenCalled();
    expect(githubToken.save).not.toHaveBeenCalled();
  });
});
