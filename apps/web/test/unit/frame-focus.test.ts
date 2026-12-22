// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepFrameFocus } from '../../src/blocks/frame-focus';

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

/** A focused frame in the page, and what is done to its focus from then on. */
function focusedFrame() {
  vi.useFakeTimers();
  const frame = document.createElement('iframe');
  document.body.append(frame);
  frame.focus();
  expect(document.activeElement).toBe(frame);
  const calls: string[] = [];
  const spy = (name: 'blur' | 'focus') => {
    const real = frame[name].bind(frame);
    frame[name] = () => {
      calls.push(name);
      real();
    };
  };
  spy('blur');
  spy('focus');
  return { frame, calls };
}

describe('keepFrameFocus (PEN-423)', () => {
  it('focuses the frame again when the window takes focus while the frame is its focused element', () => {
    const { frame, calls } = focusedFrame();
    keepFrameFocus(frame);
    window.dispatchEvent(new Event('focus'));
    vi.runAllTimers();
    expect(calls).toEqual(['blur', 'focus']);
    expect(document.activeElement).toBe(frame);
  });

  it('leaves focus alone when it is on one of the page’s own controls', () => {
    const { frame, calls } = focusedFrame();
    keepFrameFocus(frame);
    const button = document.createElement('button');
    document.body.append(button);
    window.dispatchEvent(new Event('focus'));
    // Moved on before the frame was focused again: it stays where the person put it.
    button.focus();
    vi.runAllTimers();
    window.dispatchEvent(new Event('focus'));
    vi.runAllTimers();
    expect(calls).not.toContain('focus');
    expect(document.activeElement).toBe(button);
  });

  it('stops with the editor', () => {
    const { frame, calls } = focusedFrame();
    keepFrameFocus(frame)?.();
    window.dispatchEvent(new Event('focus'));
    vi.runAllTimers();
    expect(calls).toEqual([]);
  });
});
