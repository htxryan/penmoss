// @vitest-environment happy-dom
/**
 * The graph's frames while a worker lays it out: one for each new position, never the same picture
 * again, and after a long one the page gets as long to itself (A2045). At 50,000 notes drawing
 * without a pause left the page no turn for anything else.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GraphCanvas } from '../src/graph/GraphCanvas';
import { SMALL_GRAPH } from '../src/graph/view';

const COUNT = SMALL_GRAPH + 1;
const data = {
  nodes: Array.from({ length: COUNT }, (_, n) => ({
    id: `n${n}`,
    label: `Note ${n}`,
    group: null,
    degree: 0,
    kind: 'note' as const,
  })),
  edges: [],
};

let root: Root;
let draws: number;
let now: number;
let frames: FrameRequestCallback[];
let layout: {
  onmessage: ((event: unknown) => void) | null;
  postMessage: () => void;
  terminate: () => void;
};

/** Runs the frames asked for so far, `ms` after the last. */
const frame = (ms = 16) => {
  now += ms;
  for (const run of frames.splice(0)) run(now);
};
const moved = (alpha = 0.5) =>
  layout.onmessage!({
    data: { type: 'positions', xy: new Float64Array(COUNT * 2).fill(1), alpha },
  });

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  draws = 0;
  now = 1000;
  frames = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal(
    'Worker',
    vi.fn(function () {
      layout = { onmessage: null, postMessage: vi.fn(), terminate: vi.fn() };
      return layout;
    }),
  );
  const ctx = new Proxy(
    {},
    {
      get: (_, name) => (name === 'fillRect' ? () => void draws++ : () => undefined),
      set: () => true,
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 800, 600),
  );
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() =>
    root.render(
      <GraphCanvas data={data} groups={[]} centre={null} onOpen={vi.fn()} label="Graph" />,
    ),
  );
  frame();
  frame();
  draws = 0;
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the frames of a graph laid out in a worker', () => {
  it('draws once for each new position, and nothing between them', () => {
    for (let i = 0; i < 5; i++) frame();
    expect(draws).toBe(0);
    moved();
    for (let i = 0; i < 5; i++) frame();
    expect(draws).toBe(1);
    moved();
    moved();
    for (let i = 0; i < 5; i++) frame();
    expect(draws).toBe(2);
  });

  it('rests after a long frame for as long as it took, then draws the latest', () => {
    moved();
    frame();
    expect(draws).toBe(1);
    // Painting it held the page for 400 ms.
    frame(400);
    moved();
    frame();
    frame();
    expect(draws).toBe(1);
    now += 400;
    vi.advanceTimersByTime(400);
    frame();
    expect(draws).toBe(2);
  });
});
