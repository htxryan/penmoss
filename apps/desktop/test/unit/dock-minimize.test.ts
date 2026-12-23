import { describe, expect, it } from 'vitest';
import { createDockMinimize, type MinimizeAddon } from '../../src/dock-minimize';

// A2036: windows minimize without a Dock item of their own.

const window = (id: number) => ({ id, getNativeWindowHandle: () => Buffer.from([id]) });

function setup(load?: () => MinimizeAddon, file: string | null = '/app/minimize.node') {
  const minimized: number[] = [];
  const logged: string[] = [];
  const control = createDockMinimize({
    file,
    minimized: (id) => minimized.push(id),
    log: (message) => logged.push(message),
    ...(load ? { load } : {}),
  });
  return { control, minimized, logged };
}

describe('minimizing without a Dock item', () => {
  it('hands each window to the addon, and says which one was minimized', () => {
    const watched: Array<[number[], number]> = [];
    let tell: (id: number) => void = () => undefined;
    const { control, minimized, logged } = setup(() => ({
      start: (callback) => (tell = callback),
      watch: (handle, id) => watched.push([[...handle], id]),
    }));
    control.watch(window(3));
    control.watch(window(8));
    expect(watched).toEqual([
      [[3], 3],
      [[8], 8],
    ]);
    tell(8);
    expect(minimized).toEqual([8]);
    expect(logged).toEqual([]);
  });

  it('leaves minimizing to macOS when the addon does not load or refuses a window, and logs it', () => {
    const missing = setup(() => {
      throw new Error('not signed');
    });
    missing.control.watch(window(1));
    expect(missing.logged).toEqual([
      'windows minimize into the Dock, the addon did not load: Error: not signed',
    ]);
    const refused = setup(() => ({
      start: () => undefined,
      watch: () => {
        throw new Error('no window');
      },
    }));
    refused.control.watch(window(1));
    expect(refused.logged).toEqual(['a window minimizes into the Dock: Error: no window']);
  });

  it('loads nothing where there is no addon', () => {
    const { control, logged } = setup(() => {
      throw new Error('loaded');
    }, null);
    control.watch(window(1));
    expect(logged).toEqual([]);
  });
});
