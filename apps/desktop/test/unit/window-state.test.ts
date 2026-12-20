import { describe, expect, it } from 'vitest';
import { DEFAULT_WINDOW, fitToDisplays, parseWindowState } from '../../src/window-state';

describe('window state', () => {
  const screen = [{ x: 0, y: 0, width: 1440, height: 900 }];

  it('restores a place a display still shows', () => {
    const saved = parseWindowState({ x: 100, y: 80, width: 1000, height: 700, maximized: true });
    expect(fitToDisplays(saved, screen)).toEqual({
      x: 100,
      y: 80,
      width: 1000,
      height: 700,
      maximized: true,
      fullScreen: false,
      keepOnTop: false,
    });
  });

  it('drops a place no display shows, and shrinks to fit', () => {
    const saved = parseWindowState({ x: 3000, y: 80, width: 2000, height: 1200 });
    expect(fitToDisplays(saved, screen)).toEqual({
      width: 1440,
      height: 900,
      maximized: false,
      fullScreen: false,
      keepOnTop: false,
    });
  });

  it('ignores malformed state', () => {
    expect(parseWindowState('nonsense')).toEqual(DEFAULT_WINDOW);
    expect(parseWindowState({ width: 'big', x: 1 })).toEqual(DEFAULT_WINDOW);
    expect(parseWindowState({ width: 10, height: 10 })).toMatchObject({ width: 480, height: 360 });
  });
});
