import { describe, expect, it, vi } from 'vitest';
import { registerMeaningIpc } from '../../../src/ipc/meaning';
import { createIpcHarness } from '../ipc-test-kit';

describe('registerMeaningIpc', () => {
  it('returns null/empty cleanly when the embedding service is disabled', async () => {
    const harness = createIpcHarness();
    registerMeaningIpc(harness.ipc, { meaning: null, recordSetting: vi.fn() });

    expect(await harness.invoke('meaningStatus', { caller: 'window' })).toBeNull();
    expect(await harness.invoke('meaningUpdate', { caller: 'window' }, 'nb1', [])).toEqual([]);
    expect(await harness.invoke('meaningSearch', { caller: 'window' }, 'nb1', 'q', {})).toBeNull();
    expect(
      await harness.invoke('meaningSetEnabled', { caller: 'main', gesture: true }, true),
    ).toBeNull();
    expect(
      await harness.invoke('meaningRemoveModel', { caller: 'main', gesture: true }),
    ).toBeNull();
    expect(
      await harness.invoke('meaningRemoveIndex', { caller: 'main', gesture: true }),
    ).toBeNull();
  });

  it('validates update and search inputs and delegates valid calls', async () => {
    const harness = createIpcHarness();
    const meaning = {
      status: vi.fn(() => ({ state: 'ready', enabled: true })),
      update: vi.fn(() => Promise.resolve(['n1'])),
      close: vi.fn(() => Promise.resolve(undefined)),
      search: vi.fn(() => Promise.resolve({ floor: 0.3, hits: [] })),
      wake: vi.fn(() => Promise.resolve(undefined)),
      setEnabled: vi.fn((on: boolean) =>
        Promise.resolve({ state: on ? 'ready' : 'off', enabled: on }),
      ),
      removeModel: vi.fn(() => Promise.resolve({ state: 'off', enabled: false })),
      removeIndex: vi.fn(() => Promise.resolve({ state: 'ready', enabled: true })),
    };
    const recordSetting = vi.fn();
    registerMeaningIpc(harness.ipc, { meaning: meaning as never, recordSetting });

    expect(await harness.invoke('meaningUpdate', { caller: 'window' }, 123, [])).toEqual([]);
    expect(
      await harness.invoke('meaningSearch', { caller: 'window' }, 'nb1', 'a'.repeat(2_001), {}),
    ).toBeNull();
    expect(meaning.update).not.toHaveBeenCalled();
    expect(meaning.search).not.toHaveBeenCalled();

    await harness.invoke('meaningUpdate', { caller: 'window' }, 'nb1', [
      { id: 'n1', version: 1, title: 'Hi', sections: [{ heading: null, path: [], text: 'World' }] },
    ]);
    await harness.invoke('meaningClose', { caller: 'window' }, 'nb1');
    await harness.invoke('meaningSearch', { caller: 'window' }, 'nb1', 'hello', { limit: 5 });
    await harness.invoke('meaningWake', { caller: 'window' });
    await harness.invoke('meaningSetEnabled', { caller: 'main', gesture: true }, true);
    await harness.invoke('meaningRemoveModel', { caller: 'main', gesture: true });
    await harness.invoke('meaningRemoveIndex', { caller: 'main', gesture: true });

    expect(meaning.update).toHaveBeenCalledOnce();
    expect(meaning.close).toHaveBeenCalledWith('nb1');
    expect(meaning.search).toHaveBeenCalledWith('nb1', 'hello', { limit: 5 });
    expect(recordSetting).toHaveBeenCalledWith('meaning.enabled', true);
    expect(meaning.wake).toHaveBeenCalledOnce();
    expect(meaning.removeModel).toHaveBeenCalledOnce();
    expect(meaning.removeIndex).toHaveBeenCalledOnce();
  });
});
