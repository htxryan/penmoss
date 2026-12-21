import { describe, expect, it, vi } from 'vitest';
import { CLIP_LIMITS } from '@penmoss/core/clip';
import { registerClipIpc } from '../../../src/ipc/clip';
import { createIpcHarness } from '../ipc-test-kit';

describe('registerClipIpc', () => {
  const setup = () => {
    const harness = createIpcHarness();
    const clipPage = vi.fn(() =>
      Promise.resolve({ ok: false as const, reason: 'network' as const }),
    );
    const clipPicture = vi.fn(() =>
      Promise.resolve({ ok: false as const, reason: 'network' as const }),
    );
    const clipRender = vi.fn(() =>
      Promise.resolve({ ok: false as const, reason: 'network' as const }),
    );
    registerClipIpc(harness.ipc, { clipPage, clipPicture, clipRender });
    return { harness, clipPage, clipPicture, clipRender };
  };

  it('rejects empty, non-string, or oversized URLs with scheme refusal', async () => {
    const { harness, clipPage, clipPicture, clipRender } = setup();
    const tooLong = `https://example.com/${'a'.repeat(CLIP_LIMITS.address)}`;
    expect(await harness.invoke('clipPage', { caller: 'app' }, '')).toEqual({
      ok: false,
      reason: 'scheme',
    });
    expect(await harness.invoke('clipPicture', { caller: 'app' }, 123)).toEqual({
      ok: false,
      reason: 'scheme',
    });
    expect(await harness.invoke('clipRender', { caller: 'app' }, tooLong, { html: true })).toEqual({
      ok: false,
      reason: 'scheme',
    });
    expect(clipPage).not.toHaveBeenCalled();
    expect(clipPicture).not.toHaveBeenCalled();
    expect(clipRender).not.toHaveBeenCalled();
  });

  it('forwards valid URLs and coerces clipRender flags strictly to booleans', async () => {
    const { harness, clipPage, clipPicture, clipRender } = setup();
    await harness.invoke('clipPage', { caller: 'app' }, 'https://example.com');
    await harness.invoke('clipPicture', { caller: 'app' }, 'https://example.com/a.png');
    await harness.invoke('clipRender', { caller: 'app' }, 'https://example.com', {
      html: true,
      screenshot: 'yes',
    });

    expect(clipPage).toHaveBeenCalledWith('https://example.com');
    expect(clipPicture).toHaveBeenCalledWith('https://example.com/a.png');
    expect(clipRender).toHaveBeenCalledWith('https://example.com', {
      html: true,
      screenshot: false,
    });
  });
});
