import { describe, expect, it, vi } from 'vitest';
import { registerFeedbackIpc } from '../../../src/ipc/feedback';
import { createIpcHarness, fakeEvent } from '../ipc-test-kit';

describe('registerFeedbackIpc', () => {
  const setup = () => {
    const harness = createIpcHarness();
    const fileFeedback = vi.fn(() =>
      Promise.resolve({
        status: 201,
        body: { issue: { number: 7, url: 'https://github.com/htxryan/penmoss/issues/7' } },
      }),
    );
    const log = vi.fn();
    registerFeedbackIpc(harness.ipc, { fileFeedback, log });
    return { harness, fileFeedback, log };
  };

  it('rejects malformed screenshots with 400 before calling fileFeedback', async () => {
    const { harness, fileFeedback } = setup();
    const answer = await harness.invoke('feedbackFile', { caller: 'window' }, '{}', 'not-an-array');
    expect(answer).toEqual({
      status: 400,
      body: { error: { code: 'invalid_request', message: 'Screenshots are not readable' } },
    });
    expect(fileFeedback).not.toHaveBeenCalled();
  });

  it('logs the filing status and captures the asking page as PNG bytes', async () => {
    const { harness, fileFeedback, log } = setup();
    const bytes = new Uint8Array([137, 80, 78, 71]);
    await harness.invoke('feedbackFile', { caller: 'window' }, '{"title":"bug"}', [
      { type: 'image/png', bytes },
    ]);
    expect(fileFeedback).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith('feedback filed: 201');

    const png = Buffer.from([1, 2, 3]);
    const okEvent = fakeEvent('window', {
      sender: {
        capturePage: () => Promise.resolve({ isEmpty: () => false, toPNG: () => png }),
      },
    });
    expect(await harness.invoke('feedbackCapture', { event: okEvent })).toEqual(
      new Uint8Array([1, 2, 3]),
    );

    const emptyEvent = fakeEvent('window', {
      sender: {
        capturePage: () => Promise.resolve({ isEmpty: () => true, toPNG: () => png }),
      },
    });
    expect(await harness.invoke('feedbackCapture', { event: emptyEvent })).toBeNull();

    const failEvent = fakeEvent('window', {
      sender: {
        capturePage: () => Promise.reject(new Error('gone')),
      },
    });
    expect(await harness.invoke('feedbackCapture', { event: failEvent })).toBeNull();
  });
});
