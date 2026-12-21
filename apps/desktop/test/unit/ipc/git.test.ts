import { describe, expect, it, vi } from 'vitest';
import { registerGitIpc } from '../../../src/ipc/git';
import { NEEDS_A_PERSON } from '../../../src/ipc-contract';
import { createIpcHarness } from '../ipc-test-kit';

describe('registerGitIpc', () => {
  const setup = (fromMain = true) => {
    const harness = createIpcHarness();
    const gitNotebooks = {
      list: vi.fn(() => Promise.resolve([{ localId: 'n1', hasToken: true }])),
      add: vi.fn((input: unknown) => Promise.resolve({ ok: true as const, value: input })),
      remove: vi.fn(() => Promise.resolve({ ok: true as const, value: { notebookId: 'b1' } })),
      update: vi.fn(() =>
        Promise.resolve({
          ok: true as const,
          value: { localId: 'n1', pushDelayS: 15, pullEveryMin: 5, sign: true },
        }),
      ),
      setToken: vi.fn(() => Promise.resolve({ ok: true as const, value: null })),
      purgeCheck: vi.fn(() => Promise.resolve({ ok: true as const, value: null })),
      restoreCheck: vi.fn(() => Promise.resolve({ ok: true as const, value: null })),
      purgesToConfirm: vi.fn(() => Promise.resolve({ ok: true as const, value: [] })),
      writerSecret: vi.fn(() => Promise.resolve({ ok: true as const, value: 'sec' })),
      op: vi.fn(() => Promise.resolve({ ok: true as const, value: 'ok' })),
      cancel: vi.fn(),
      identity: vi.fn(() => Promise.resolve({ name: 'Ryan', email: 'ryan@example.com' })),
      forAgents: vi.fn(() => Promise.resolve([{ entry: { localId: 'n1' }, token: 'ghp_123' }])),
    };
    const githubToken = {
      logins: vi.fn(() => Promise.resolve(['htxryan'])),
      token: vi.fn(() => Promise.resolve('ghp_123')),
    };
    const recordSetting = vi.fn();
    registerGitIpc(harness.ipc, {
      gitNotebooks: gitNotebooks as never,
      githubToken,
      fromMainWindow: () => fromMain,
      recordSetting,
    });
    return { harness, gitNotebooks, githubToken, recordSetting };
  };

  it('attaches matched GitHub account login to gitList entries', async () => {
    const { harness } = setup();
    const list = await harness.invoke('gitList', { caller: 'app' });
    expect(list).toEqual([{ localId: 'n1', hasToken: true, account: 'htxryan' }]);
  });

  it('only supplies the signed-in GitHub token for main-window https://github.com/ adds', async () => {
    const { harness, gitNotebooks, githubToken } = setup(true);
    expect(await harness.invoke('gitAdd', { caller: 'window' }, 'bad')).toBeNull();

    await harness.invoke(
      'gitAdd',
      { caller: 'window' },
      {
        remote: 'https://github.com/htxryan/notes.git',
        branch: 'main',
        dir: '',
        name: 'Notes',
        githubSignIn: true,
        githubAccount: 'htxryan',
      },
    );
    expect(githubToken.token).toHaveBeenCalledWith('htxryan');
    expect(gitNotebooks.add).toHaveBeenLastCalledWith(
      expect.objectContaining({ token: 'ghp_123' }),
    );

    githubToken.token.mockClear();
    await harness.invoke(
      'gitAdd',
      { caller: 'window' },
      {
        remote: 'https://evil.example/repo.git',
        branch: 'main',
        dir: '',
        githubSignIn: true,
      },
    );
    expect(githubToken.token).not.toHaveBeenCalled();
    expect(gitNotebooks.add).toHaveBeenLastCalledWith(expect.objectContaining({ token: null }));
  });

  it('requires a gesture for author/name updates and forwards remaining git calls', async () => {
    const { harness, gitNotebooks, recordSetting } = setup();
    expect(
      await harness.invoke('gitUpdate', { caller: 'window', gesture: false }, 'n1', {
        name: 'Renamed',
      }),
    ).toEqual(NEEDS_A_PERSON);
    expect(gitNotebooks.update).not.toHaveBeenCalled();

    await harness.invoke('gitUpdate', { caller: 'window', gesture: false }, 'n1', {
      pushDelayS: 15,
    });
    expect(recordSetting).toHaveBeenCalledWith('git.pushAfter', 15);

    await harness.invoke('gitCancel', { caller: 'window' }, 123);
    expect(gitNotebooks.cancel).not.toHaveBeenCalled();
    await harness.invoke('gitCancel', { caller: 'window' }, 'n1');
    expect(gitNotebooks.cancel).toHaveBeenCalledWith('n1');

    await harness.invoke('gitPurgesToConfirm', { caller: 'window' }, 'n1', undefined);
    expect(gitNotebooks.purgesToConfirm).toHaveBeenCalledWith('n1', []);
    await harness.invoke('gitIdentity', { caller: 'window' });
    expect(gitNotebooks.identity).toHaveBeenCalledOnce();
  });
});
