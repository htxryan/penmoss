/**
 * A big graph's layout in a worker (A1794): the page draws the worker's latest positions, holds
 * a dragged node where the pointer is, and goes on laying out itself if the worker fails. A small
 * graph never starts one.
 */
import { describe, expect, it } from 'vitest';
import { buildGraph, syntheticGraph } from '../src/graph/model';
import { openLayout } from '../src/graph/worker-layout';
import { createLayout, layoutStart, simulateLayout } from '../src/graph/layout';
import {
  startNumbers,
  startOf,
  type FromLayout,
  type ToLayout,
} from '../src/graph/layout-protocol';
import { SMALL_GRAPH } from '../src/graph/view';

/** A worker that runs nothing: the test plays its part. */
class FakeWorker {
  readonly sent: ToLayout[] = [];
  terminated = false;
  onmessage: ((event: MessageEvent<FromLayout>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  postMessage(message: ToLayout) {
    this.sent.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  /** The worker's positions: every node at (i, -i), with `alpha`. */
  positions(count: number, alpha: number) {
    const xy = new Float64Array(count * 2);
    for (let i = 0; i < count; i++) {
      xy[2 * i] = i;
      xy[2 * i + 1] = -i;
    }
    this.onmessage?.({ data: { type: 'positions', xy, alpha } } as MessageEvent<FromLayout>);
  }
}

const graph = (notes: number) => buildGraph(syntheticGraph(notes, notes * 2), { kind: 'global' });

describe('a graph’s layout', () => {
  it('of a small graph is laid out on the page, settled, with no worker', () => {
    let made = 0;
    const layout = openLayout(graph(SMALL_GRAPH), null, new Map(), () => undefined, {
      worker: () => {
        made++;
        return new FakeWorker() as unknown as Worker;
      },
    });
    expect(made).toBe(0);
    expect(layout.inWorker ?? false).toBe(false);
    expect(layout.alpha).toBeLessThan(0.05);
  });

  it('of a big graph moves in a worker, and the page draws its latest positions', () => {
    const fake = new FakeWorker();
    let moved = 0;
    const data = graph(1000);
    const layout = openLayout(data, null, new Map(), () => moved++, {
      worker: () => fake as unknown as Worker,
    });
    expect(layout.inWorker).toBe(true);
    expect(fake.sent[0]).toMatchObject({ type: 'start', start: { centre: -1, reused: 0 } });
    // Moving until the worker says otherwise: the page keeps drawing frames.
    expect(layout.tick()).toBe(true);
    fake.positions(data.nodes.length, 0.5);
    expect(moved).toBe(1);
    expect(layout.tick()).toBe(true);
    expect(layout.nodes[7]).toMatchObject({ x: 7, y: -7 });
    fake.positions(data.nodes.length, 0.0005);
    expect(layout.tick()).toBe(false);
    // A drag: held where the pointer is, at once and against the worker's positions.
    const node = layout.nodes[3]!;
    layout.pin(node, { x: 500, y: 600 });
    layout.reheat(0.2);
    expect(fake.sent.at(-2)).toEqual({ type: 'pin', index: 3, at: { x: 500, y: 600 } });
    expect(fake.sent.at(-1)).toEqual({ type: 'reheat', alpha: 0.2 });
    expect(layout.tick()).toBe(true);
    fake.positions(data.nodes.length, 0.2);
    layout.tick();
    expect(node).toMatchObject({ x: 500, y: 600 });
    layout.pin(node, null);
    fake.positions(data.nodes.length, 0.1);
    layout.tick();
    expect(node).toMatchObject({ x: 3, y: -3 });
    layout.stop();
    expect(fake.terminated).toBe(true);
  });

  it('moves in a worker just as it would on the page, from the numbers sent', () => {
    const data = graph(1000);
    const previous = new Map([['n3', { x: 40, y: -7 }]]);
    const here = createLayout(data, 'n5', previous);
    const start = layoutStart(data, 'n5', previous);
    const places = new Map(start.nodes.map((node, i) => [node, i]));
    const there = simulateLayout(
      startOf(structuredClone(startNumbers(start, (node) => places.get(node)!))),
    );
    for (let i = 0; i < 5; i++) {
      here.tick();
      there.tick();
    }
    expect(there.alpha).toBe(here.alpha);
    expect(there.nodes.map(({ x, y }) => [x, y])).toEqual(here.nodes.map(({ x, y }) => [x, y]));
    expect(there.nodes[5]).toMatchObject({ x: 0, y: 0 });
  });

  it('goes on on the page, from where it got to, when the worker fails', () => {
    const fake = new FakeWorker();
    const data = graph(1000);
    const layout = openLayout(data, null, new Map(), () => undefined, {
      worker: () => fake as unknown as Worker,
    });
    fake.positions(data.nodes.length, 0.3);
    layout.tick();
    fake.onerror?.(new Event('error'));
    expect(fake.terminated).toBe(true);
    expect(layout.inWorker).toBe(false);
    // It moves on from the worker's positions, and settles.
    expect(layout.nodes[5]!.x).toBeCloseTo(5, 0);
    let steps = 0;
    while (layout.tick()) steps++;
    expect(steps).toBeGreaterThan(0);
    expect(layout.alpha).toBeLessThan(0.001);
    for (const node of layout.nodes) expect(Number.isFinite(node.x + node.y)).toBe(true);
  });

  it('is laid out on the page when no worker can start', () => {
    const layout = openLayout(graph(1000), null, new Map(), () => undefined, {
      worker: () => {
        throw new Error('refused');
      },
    });
    expect(layout.inWorker ?? false).toBe(false);
    expect(layout.tick()).toBe(true);
  });
});
