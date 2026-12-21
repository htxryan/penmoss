import { describe, expect, it, vi } from 'vitest';
import { registerAiIpc } from '../../../src/ipc/ai';
import { createIpcHarness } from '../ipc-test-kit';

describe('registerAiIpc', () => {
  const setup = () => {
    const harness = createIpcHarness();
    const aiProviders = {
      status: vi.fn(() => Promise.resolve({ asked: false, providers: [] })),
      saveKey: vi.fn(() =>
        Promise.resolve({ ok: true as const, status: { asked: true, providers: [] } }),
      ),
      removeKey: vi.fn(() =>
        Promise.resolve({ ok: true as const, status: { asked: true, providers: [] } }),
      ),
      markAsked: vi.fn(() => Promise.resolve({ asked: true, providers: [] })),
      test: vi.fn(() => Promise.resolve({ ok: true, message: 'Connected.' })),
      describe: vi.fn(() => Promise.resolve({ ok: true as const, text: 'Summary.' })),
    };
    registerAiIpc(harness.ipc, { aiProviders: aiProviders as never });
    return { harness, aiProviders };
  };

  it('validates saveKey and describe inputs before delegating', async () => {
    const { harness, aiProviders } = setup();
    expect(await harness.invoke('aiSaveKey', { caller: 'main', gesture: true }, 42)).toEqual({
      ok: false,
      message: 'That doesn’t look like an API key.',
    });
    expect(
      await harness.invoke('aiSaveKey', { caller: 'main', gesture: true }, 'x'.repeat(401)),
    ).toEqual({
      ok: false,
      message: 'That doesn’t look like an API key.',
    });
    expect(aiProviders.saveKey).not.toHaveBeenCalled();

    expect(
      await harness.invoke('aiDescribe', { caller: 'window' }, 'anthropic', 123, 'hi'),
    ).toEqual({
      ok: false,
      code: 'failed',
      message: 'The request was not valid.',
    });
    expect(
      await harness.invoke(
        'aiDescribe',
        { caller: 'window' },
        'anthropic',
        'claude',
        'x'.repeat(200_001),
      ),
    ).toEqual({
      ok: false,
      code: 'failed',
      message: 'The request was not valid.',
    });
    expect(aiProviders.describe).not.toHaveBeenCalled();
  });

  it('delegates valid calls and sanitises invalid provider in aiTest', async () => {
    const { harness, aiProviders } = setup();
    await harness.invoke('aiStatus', { caller: 'window' });
    await harness.invoke('aiSaveKey', { caller: 'main', gesture: true }, 'sk-ant-valid');
    await harness.invoke('aiRemoveKey', { caller: 'main', gesture: true });
    await harness.invoke('aiAsked', { caller: 'main' });
    await harness.invoke('aiTest', { caller: 'main' }, 999);
    await harness.invoke('aiDescribe', { caller: 'window' }, 'anthropic', 'claude-haiku', 'prompt');

    expect(aiProviders.status).toHaveBeenCalledOnce();
    expect(aiProviders.saveKey).toHaveBeenCalledWith('sk-ant-valid');
    expect(aiProviders.removeKey).toHaveBeenCalledOnce();
    expect(aiProviders.markAsked).toHaveBeenCalledOnce();
    expect(aiProviders.test).toHaveBeenCalledWith('');
    expect(aiProviders.describe).toHaveBeenCalledWith('anthropic', 'claude-haiku', 'prompt');
  });
});
