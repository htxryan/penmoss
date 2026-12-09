import { describe, expect, it } from 'vitest';
import { FrameError, FrameHost, type FrameSpec } from '../src/host';
import type { Answer, Start } from '../src/protocol';

/** A stand-in window that the host listens on, and a frame that says hello to it. */
function setup() {
  const target = new EventTarget() as unknown as Window;
  const host = new FrameHost(target);
  const frame = () => {
    const got: { start?: Start | undefined; port?: MessagePort | undefined } = {};
    const source = {
      postMessage: (data: Start, _origin: string, ports: MessagePort[]) => {
        got.start = data;
        got.port = ports[0];
      },
    };
    const hello = (token: string, api = 1) => {
      // A real frame's window; MessageEvent's constructor takes only a port as its source.
      const event = new MessageEvent('message', { data: { penmoss: 'hello', api, token } });
      Object.defineProperty(event, 'source', { value: source });
      target.dispatchEvent(event);
    };
    return { got, hello };
  };
  return { host, frame };
}

const spec = (over: Partial<FrameSpec> = {}): FrameSpec => ({
  start: {
    kind: 'plugin',
    entry: 'viewer.html',
    files: [],
    theme: { dark: false, vars: {} },
    context: {},
  },
  handlers: {
    'ui.toast': (params) => ({ shown: params }),
    'notes.read': () => {
      throw new FrameError('not_allowed', 'It needs Read Your Notes.');
    },
  },
  ...over,
});

function call(port: MessagePort, id: number, method: string, params?: unknown): Promise<Answer> {
  return new Promise((resolve) => {
    port.onmessage = (event: MessageEvent<Answer>) => {
      if (event.data.id === id) resolve(event.data);
    };
    port.postMessage({ id, method, params });
  });
}

describe('the frame host', () => {
  it('starts only a frame whose token it issued, and answers its calls', async () => {
    const { host, frame } = setup();
    const stranger = frame();
    stranger.hello('made-up');
    expect(stranger.got.start).toBeUndefined();

    let started = 0;
    host.expect('tok', spec({ onStarted: () => started++ }));
    const viewer = frame();
    viewer.hello('tok', 2);
    expect(viewer.got.start).toBeUndefined();
    viewer.hello('tok');
    expect(viewer.got.start).toMatchObject({
      penmoss: 'start',
      api: 1,
      kind: 'plugin',
      entry: 'viewer.html',
    });
    expect(started).toBe(1);
    const port = viewer.got.port!;
    expect(await call(port, 1, 'ui.toast', { text: 'Hi' })).toEqual({
      id: 1,
      result: { shown: { text: 'Hi' } },
    });
    expect(await call(port, 2, 'notes.read')).toEqual({
      id: 2,
      error: { code: 'not_allowed', message: 'It needs Read Your Notes.' },
    });
    expect(await call(port, 3, 'toString')).toMatchObject({
      id: 3,
      error: { code: 'unknown_method' },
    });
    port.close();
    host.dispose();
  });

  it('starts a reloaded frame afresh, refuses another window with its token, and forgets one it was told to', () => {
    const { host, frame } = setup();
    const forget = host.expect('tok', spec());
    const first = frame();
    first.hello('tok');
    const port = first.got.port;
    // The same window, reloaded: a new port.
    first.hello('tok');
    expect(first.got.port).toBeDefined();
    expect(first.got.port).not.toBe(port);
    // Another window with the same runner URL can't take the frame over (A1820).
    const copy = frame();
    copy.hello('tok');
    expect(copy.got.start).toBeUndefined();
    forget();
    const after = frame();
    after.hello('tok');
    expect(after.got.start).toBeUndefined();
    host.dispose();
  });
});
