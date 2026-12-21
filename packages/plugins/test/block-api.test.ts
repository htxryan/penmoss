import { describe, expect, it } from 'vitest';
import { blockApi, isPicture } from '../src/frame/block-api';
import { renderBlockFrame } from '../src/frame/start';
import type { FramePlatform } from '../src/frame/page-frames';

/** A handler's call as a promise, so one that throws at once rejects as one that fails later. */
const call = (
  api: { handlers: Record<string, ((params: unknown) => unknown) | undefined> },
  name: string,
  params: unknown,
) => Promise.resolve().then(() => api.handlers[name]!(params));

const SVG = new TextEncoder().encode(
  '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>',
);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

function setUp(saveFile = true) {
  const done: unknown[] = [];
  const saved: unknown[] = [];
  const events: string[] = [];
  const statuses: string[] = [];
  let cancelled = 0;
  const api = blockApi({
    open: { source: null, title: 'New Excalidraw Diagram', dark: true },
    picture: 'svg',
    ui: { toast: () => {}, openNote: () => {}, openLink: () => {} },
    actions: {
      saving: () => {},
      done: (result) => {
        done.push(result);
        return Promise.resolve();
      },
      cancel: () => cancelled++,
      status: (text) => statuses.push(text),
      ...(saveFile ? { saveFile: (file: unknown) => saved.push(file) } : {}),
    },
  });
  return { api, done, saved, events, statuses, cancelled: () => cancelled };
}

describe('the block editor’s API (T10)', () => {
  it('opens on the block, and gives back its source and picture when the app’s Done asks', async () => {
    const { api, done, events } = setUp();
    expect(api.finish()).toBe(false);
    api.started({ emit: (event) => events.push(event), close: () => {} });
    expect(await api.handlers['block.open']!(undefined)).toEqual({
      source: null,
      title: 'New Excalidraw Diagram',
      dark: true,
      picture: 'svg',
      saveFile: true,
      render: false,
    });
    expect(api.finish()).toBe(true);
    expect(events).toEqual(['block.finish']);
    const source = new TextEncoder().encode('{}');
    await api.handlers['block.done']!({ source, picture: SVG, alt: '  A Sketch ' });
    expect(done).toEqual([{ source, picture: SVG, alt: 'A Sketch' }]);
    // Once done, it's done.
    expect(api.finish()).toBe(false);
    await expect(call(api, 'block.done', { source, picture: SVG })).rejects.toThrow('already done');
  });

  it('takes only a picture of the block’s type, and only bytes', async () => {
    const { api } = setUp();
    const source = new Uint8Array(1);
    await expect(call(api, 'block.done', { source, picture: PNG })).rejects.toThrow('must be SVG');
    await expect(
      call(api, 'block.done', {
        source,
        picture: new TextEncoder().encode('<html><svg></svg>'),
      }),
    ).rejects.toThrow('must be SVG');
    await expect(call(api, 'block.done', { source: 'x', picture: SVG })).rejects.toThrow('bytes');
    expect(isPicture(PNG, 'png')).toBe(true);
    expect(isPicture(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '), 'webp')).toBe(true);
    expect(isPicture(SVG, 'png')).toBe(false);
  });

  it('cancels once, and saves a file only where the app can, under a plain name', () => {
    const { api, saved, cancelled } = setUp();
    api.handlers['block.cancel']!(undefined);
    api.handlers['block.cancel']!(undefined);
    expect(cancelled()).toBe(1);
    api.handlers['ui.saveFile']!({
      name: '../../My: Drawing.excalidraw',
      bytes: new Uint8Array(2),
      type: 'application/json',
    });
    expect(saved).toEqual([
      { name: 'My- Drawing.excalidraw', bytes: new Uint8Array(2), type: 'application/json' },
    ]);
    expect(() =>
      api.handlers['ui.saveFile']!({ name: 'no-extension', bytes: new Uint8Array(1) }),
    ).toThrow('extension');
    const none = setUp(false);
    expect(() =>
      none.api.handlers['ui.saveFile']!({ name: 'a.png', bytes: new Uint8Array(1) }),
    ).toThrow('can’t be saved here');
    // A block editor never opens another note.
    expect(none.api.handlers['ui.openNote']).toBeUndefined();
  });
});

describe('block.status', () => {
  it('passes the editor’s words on, tidied and capped', async () => {
    const { api, statuses } = setUp();
    await api.handlers['block.status']!({ text: '  Rectangle tool,\n 2 shapes ' });
    await api.handlers['block.status']!({ text: 'x'.repeat(500) });
    expect(statuses).toEqual(['Rectangle tool, 2 shapes', 'x'.repeat(200)]);
    await expect(call(api, 'block.status', { text: 3 })).rejects.toThrow('must be a string');
  });
});

describe('blockTypes (PEN-296 T10)', () => {
  it('gives another plugin’s block an item id every platform takes', async () => {
    const { blockItemId } = await import('../src/blocks');
    expect(blockItemId('com.example.stamps/stamp')).toBe('plugin-com-example-stamps-stamp');
    const long = blockItemId('org.example.a-very-long-plugin-name/and-a-long-block');
    expect(long).toMatch(/^[A-Za-z0-9-]{1,40}$/);
    expect(long).not.toBe(blockItemId('org.example.a-very-long-plugin-name/and-a-long-blocks'));
  });

  it('offers each block of a plugin that is on, Excalidraw as the drawing it always was', async () => {
    const { blockTypes } = await import('../src/blocks');
    const { PluginRegistry } = await import('../src/registry');
    const { SHIPPED, EXCALIDRAW_ID } = await import('../src/shipped');
    const { turnOn } = await import('../src/state');
    // Off until turned on, as every plugin.
    expect(blockTypes(new PluginRegistry(SHIPPED, [], {}))).toEqual([]);
    const excalidraw = SHIPPED.find((each) => each.id === EXCALIDRAW_ID)!;
    const types = blockTypes(new PluginRegistry(SHIPPED, [], turnOn({}, excalidraw)));
    expect(types.map((type) => [type.id, type.item, type.source, type.picture])).toEqual([
      [`${EXCALIDRAW_ID}/excalidraw`, 'drawing', 'excalidraw', 'svg'],
    ]);
    expect(types[0]!.insert).toEqual({
      title: 'Diagram: Excalidraw',
      keywords: ['draw', 'drawing', 'sketch', 'whiteboard', 'canvas'],
      command: 'editor.insert.drawing',
    });
    // Turned off, its blocks are pictures, and the slash menu offers none.
    const off = new PluginRegistry(SHIPPED, [], {
      [EXCALIDRAW_ID]: { on: false, permissions: [], network: [] },
    });
    expect(blockTypes(off)).toEqual([]);
  });
});

// PEN-296 T5: a block an agent wrote, drawn in a frame no one sees.
describe('a block drawn in a hidden frame', () => {
  type Expected = {
    start: Record<string, unknown>;
    handlers: Record<string, (params: unknown) => unknown>;
    onStarted: (frame: { emit: (event: string) => void; close: () => void }) => void;
  };
  function platform() {
    const expected: Expected[] = [];
    const fake = {
      sign: () => Promise.resolve({ url: 'https://runner.test/frame', token: 't' }),
      host: () => ({
        expect: (_token: string, options: Expected) => {
          expected.push(options);
          return () => undefined;
        },
      }),
      theme: () => ({ dark: false }),
      attachment: () => Promise.resolve(null),
    } as unknown as FramePlatform;
    return { fake, expected };
  }
  const source = new TextEncoder().encode('{"type":"excalidraw","elements":[]}');
  const options = (fake: FramePlatform, timeoutMs = 2_000) => ({
    platform: fake,
    plugin: { id: 'app.penmoss.excalidraw', name: 'Excalidraw' },
    grant: { network: [] },
    entry: 'editor.html',
    assets: 'https://app.test/plugins/excalidraw/',
    source,
    picture: 'svg' as const,
    timeoutMs,
  });

  it('opens the editor in render mode and settles with the picture it gives', async () => {
    const { fake, expected } = platform();
    const rendered = await renderBlockFrame(options(fake));
    expect(rendered.url).toBe('https://runner.test/frame');
    const frame = expected[0]!;
    frame.onStarted({ emit: () => {}, close: () => {} });
    expect(await frame.handlers['block.open']!(undefined)).toMatchObject({
      source,
      render: true,
      saveFile: false,
    });
    await frame.handlers['block.done']!({ source, picture: SVG });
    expect(await rendered.picture).toEqual(SVG);
  });

  it('asks an editor that knows nothing of render mode to finish, until it does', async () => {
    const { fake, expected } = platform();
    const rendered = await renderBlockFrame(options(fake));
    const frame = expected[0]!;
    const events: string[] = [];
    frame.onStarted({ emit: (event) => events.push(event), close: () => {} });
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect(events.filter((event) => event === 'block.finish').length).toBeGreaterThanOrEqual(2);
    await frame.handlers['block.done']!({ source, picture: SVG });
    expect(await rendered.picture).toEqual(SVG);
  });

  it('settles with nothing when the editor cancels or never answers', async () => {
    const first = platform();
    const cancelled = await renderBlockFrame(options(first.fake));
    first.expected[0]!.handlers['block.cancel']!(undefined);
    expect(await cancelled.picture).toBeNull();
    const silent = await renderBlockFrame(options(platform().fake, 50));
    expect(await silent.picture).toBeNull();
  });
});
