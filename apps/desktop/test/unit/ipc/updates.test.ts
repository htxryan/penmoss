import { describe, expect, it, vi } from 'vitest';
import { registerUpdatesIpc } from '../../../src/ipc/updates';
import { createIpcHarness } from '../ipc-test-kit';

describe('registerUpdatesIpc', () => {
  const setup = () => {
    const harness = createIpcHarness();
    const state = { phase: 'idle', channel: 'alpha', auto: true };
    const updates = {
      current: vi.fn(() => Promise.resolve(state)),
      check: vi.fn(() => Promise.resolve(state)),
      setAuto: vi.fn(() => Promise.resolve(state)),
      setChannel: vi.fn(() => Promise.resolve(state)),
      install: vi.fn(() => Promise.resolve(state)),
      acknowledge: vi.fn(() => Promise.resolve(state)),
    };
    const releaseNotes = {
      refresh: vi.fn(() => Promise.resolve(undefined)),
      current: vi.fn(() => Promise.resolve({ entries: [] })),
    };
    registerUpdatesIpc(harness.ipc, {
      updates: updates as never,
      releaseNotes: releaseNotes as never,
    });
    return { harness, updates, releaseNotes };
  };

  it('validates setAuto and setChannel arguments and refreshes notes on updatesNotes', async () => {
    const { harness, updates, releaseNotes } = setup();
    expect(
      await harness.invoke('updatesSetAuto', { caller: 'main', gesture: true }, 'yes'),
    ).toBeNull();
    expect(
      await harness.invoke('updatesSetChannel', { caller: 'main', gesture: true }, 'nightly'),
    ).toBeNull();
    expect(updates.setAuto).not.toHaveBeenCalled();
    expect(updates.setChannel).not.toHaveBeenCalled();

    await harness.invoke('updatesSetAuto', { caller: 'main', gesture: true }, false);
    await harness.invoke('updatesSetChannel', { caller: 'main', gesture: true }, 'stable');
    await harness.invoke('updatesInstall', { caller: 'main', gesture: true });
    await harness.invoke('updatesAcknowledge', { caller: 'main', gesture: true });
    await harness.invoke('updatesState', { caller: 'window' });
    await harness.invoke('updatesCheck', { caller: 'window' });
    await harness.invoke('updatesNotes', { caller: 'window' });

    expect(updates.setAuto).toHaveBeenCalledWith(false);
    expect(updates.setChannel).toHaveBeenCalledWith('stable');
    expect(updates.install).toHaveBeenCalledOnce();
    expect(updates.acknowledge).toHaveBeenCalledOnce();
    expect(releaseNotes.current).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(releaseNotes.refresh).toHaveBeenCalledWith('alpha');
  });
});
