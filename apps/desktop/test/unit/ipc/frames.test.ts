import { describe, expect, it, vi } from 'vitest';
import { registerFramesIpc } from '../../../src/ipc/frames';
import { createIpcHarness } from '../ipc-test-kit';

describe('registerFramesIpc', () => {
  it('signs grants from main/note windows and refuses the capture window', async () => {
    const harness = createIpcHarness();
    const signFrame = vi.fn(() => ({ url: 'penmoss-frame://abc/', token: 'tok' }));
    registerFramesIpc(harness.ipc, { signFrame });

    expect(await harness.invoke('framesSign', { caller: 'app' }, { plugin: 'maps' })).toBeNull();
    expect(signFrame).not.toHaveBeenCalled();

    expect(await harness.invoke('framesSign', { caller: 'window' }, { plugin: 'maps' })).toEqual({
      url: 'penmoss-frame://abc/',
      token: 'tok',
    });
    expect(signFrame).toHaveBeenCalledWith({ plugin: 'maps' });
  });
});
