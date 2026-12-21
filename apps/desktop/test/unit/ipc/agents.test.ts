import { describe, expect, it, vi } from 'vitest';
import { registerAgentsIpc } from '../../../src/ipc/agents';
import { NEEDS_A_PERSON } from '../../../src/ipc-contract';
import { createIpcHarness } from '../ipc-test-kit';

describe('registerAgentsIpc', () => {
  const setup = () => {
    const harness = createIpcHarness();
    const localAgents = {
      list: vi.fn(() => Promise.resolve({ ok: true as const, value: [] })),
      disconnect: vi.fn(() => Promise.resolve({ ok: true as const, value: null })),
      cliStatus: vi.fn(() =>
        Promise.resolve({
          installed: true,
          path: '/usr/local/bin/penmoss',
          onPath: true,
        }),
      ),
      installCli: vi.fn(() =>
        Promise.resolve({
          ok: true as const,
          value: { installed: true, path: '/usr/local/bin/penmoss', onPath: true },
        }),
      ),
      removeCli: vi.fn(() =>
        Promise.resolve({
          ok: true as const,
          value: { installed: false, path: '/usr/local/bin/penmoss', onPath: false },
        }),
      ),
    };
    const nativeHostInstaller = {
      status: vi.fn(() =>
        Promise.resolve({
          connected: false,
          browsers: [],
          script: '/tmp/host',
        }),
      ),
      connect: vi.fn(() =>
        Promise.resolve({
          connected: true,
          browsers: ['chrome'],
          script: '/tmp/host',
        }),
      ),
      disconnect: vi.fn(() =>
        Promise.resolve({
          connected: false,
          browsers: [],
          script: '/tmp/host',
        }),
      ),
    };
    registerAgentsIpc(harness.ipc, {
      localAgents: localAgents as never,
      nativeHostInstaller: nativeHostInstaller as never,
    });
    return { harness, localAgents, nativeHostInstaller };
  };

  it('forwards agent, CLI, and native host calls from the main window', async () => {
    const { harness, localAgents, nativeHostInstaller } = setup();
    await harness.invoke('agentsList', { caller: 'main' }, 'nb1');
    await harness.invoke('agentsDisconnect', { caller: 'main', gesture: true }, 'nb1', true);
    await harness.invoke('cliStatus', { caller: 'main' });
    await harness.invoke('cliInstall', { caller: 'main', gesture: true });
    await harness.invoke('cliRemove', { caller: 'main', gesture: true });
    await harness.invoke('extensionHostStatus', { caller: 'main' });
    await harness.invoke('extensionHostConnect', { caller: 'main', gesture: true });
    await harness.invoke('extensionHostDisconnect', { caller: 'main', gesture: true });

    expect(localAgents.list).toHaveBeenCalledWith('nb1');
    expect(localAgents.disconnect).toHaveBeenCalledWith('nb1', true);
    expect(localAgents.cliStatus).toHaveBeenCalledOnce();
    expect(localAgents.installCli).toHaveBeenCalledOnce();
    expect(localAgents.removeCli).toHaveBeenCalledOnce();
    expect(nativeHostInstaller.status).toHaveBeenCalledOnce();
    expect(nativeHostInstaller.connect).toHaveBeenCalledOnce();
    expect(nativeHostInstaller.disconnect).toHaveBeenCalledOnce();
  });

  it('enforces main-window and gesture guards on sensitive mutations', async () => {
    const { harness, localAgents, nativeHostInstaller } = setup();
    expect(await harness.invoke('agentsList', { caller: 'window' }, 'nb1')).toBeNull();
    expect(
      await harness.invoke('agentsDisconnect', { caller: 'main', gesture: false }, 'nb1', false),
    ).toEqual(NEEDS_A_PERSON);
    expect(await harness.invoke('cliInstall', { caller: 'main', gesture: false })).toEqual(
      NEEDS_A_PERSON,
    );
    expect(
      await harness.invoke('extensionHostConnect', { caller: 'main', gesture: false }),
    ).toBeNull();
    expect(localAgents.list).not.toHaveBeenCalled();
    expect(localAgents.disconnect).not.toHaveBeenCalled();
    expect(localAgents.installCli).not.toHaveBeenCalled();
    expect(nativeHostInstaller.connect).not.toHaveBeenCalled();
  });
});
