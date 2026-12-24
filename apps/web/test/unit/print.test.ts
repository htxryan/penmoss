// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PenmossDesktop } from '@penmoss/host-api';
import { startPrinting } from '../../src/print';

// A2054: a page prints in the light colours, and in the Mac app once its pictures are drawn.

let stop: () => void = () => undefined;
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  stop();
  vi.useRealTimers();
  document.body.replaceChildren();
});

function mac() {
  let ask: () => void = () => undefined;
  let close: (printed: boolean) => void = () => undefined;
  const show = vi.fn(() => new Promise<boolean>((resolve) => (close = resolve)));
  const bridge = {
    print: {
      onAsked: (listener: () => void) => {
        ask = listener;
        return () => undefined;
      },
      show,
    },
  } as unknown as PenmossDesktop;
  return { bridge, show, ask: () => ask(), close: (printed: boolean) => close(printed) };
}

describe('printing (A2054)', () => {
  it('shows the light colours while a browser prints', () => {
    const print = vi.fn();
    stop = startPrinting(window, { print }, null);
    window.dispatchEvent(new Event('beforeprint'));
    expect(print).toHaveBeenLastCalledWith(true);
    window.dispatchEvent(new Event('afterprint'));
    expect(print).toHaveBeenLastCalledWith(false);
  });

  it('waits for a diagram in the Mac app, and puts the colours back when the panel closes', async () => {
    const { bridge, show, ask, close } = mac();
    const print = vi.fn();
    document.body.innerHTML = '<div data-diagram="loading"></div>';
    stop = startPrinting(window, { print }, bridge);
    ask();
    // A second choice while it gets ready is the same one.
    ask();
    expect(print).toHaveBeenLastCalledWith(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(show).not.toHaveBeenCalled();
    document.querySelector('div')!.dataset['diagram'] = 'rendered';
    await vi.advanceTimersByTimeAsync(500);
    expect(show).toHaveBeenCalledOnce();
    expect(print).toHaveBeenLastCalledWith(true);
    close(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(print).toHaveBeenLastCalledWith(false);
  });

  it('prints without a picture that never comes', async () => {
    const { bridge, show, ask } = mac();
    document.body.innerHTML = '<div data-state="loading"></div>';
    stop = startPrinting(window, { print: vi.fn() }, bridge);
    ask();
    await vi.advanceTimersByTimeAsync(6000);
    expect(show).toHaveBeenCalledOnce();
  });
});
