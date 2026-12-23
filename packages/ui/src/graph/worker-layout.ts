/**
 * A graph's layout, run where it does not hold the page up (A1794). A graph of a few hundred notes
 * settles at once, here, before its first frame. A bigger one is laid out in a worker
 * (`layout-worker.ts`): at 10,000 notes one step of the layout took 30 ms, so on the page's own
 * thread the graph opened after a second and a half of nothing, then moved at 20 frames a second.
 * The page draws the worker's latest positions each frame and keeps the pointer and the keys. If
 * no worker can run, or it fails, the layout goes on here from where it got to.
 */
import { createLayout, layoutStart, simulateLayout, type Layout, type LayoutNode } from './layout';
import { startNumbers, type FromLayout, type ToLayout } from './layout-protocol';
import { DEFAULT_GRAPH_TUNING, type GraphTuning } from '@penmoss/core/graph-tuning';
import type { GraphData } from './model';
import { openingTicks, SMALL_GRAPH } from './view';

/** The layout's alpha below which it has stopped moving (d3-force's `alphaMin`). */
const SETTLED = 0.001;

/**
 * A layout of `data` for a page to draw: settled already when small, else moving in a worker.
 * `moved` is called whenever the worker has new positions, so the page draws a frame.
 */
export function openLayout(
  data: GraphData,
  centre: string | null,
  previous: ReadonlyMap<string, { x: number; y: number }>,
  moved: () => void,
  options: { readonly worker?: () => Worker; readonly tuning?: GraphTuning } = {},
): Layout {
  const tuning = options.tuning ?? DEFAULT_GRAPH_TUNING;
  const make =
    options.worker ??
    (typeof Worker === 'undefined'
      ? null
      : () => new Worker(new URL('./layout-worker.ts', import.meta.url), { type: 'module' }));
  if (data.nodes.length <= SMALL_GRAPH || !make) {
    return settledHere(data, centre, previous, tuning);
  }
  let worker: Worker;
  try {
    worker = make();
  } catch {
    return settledHere(data, centre, previous, tuning);
  }
  return new WorkerLayout(worker, data, centre, previous, moved, tuning);
}

function settledHere(
  data: GraphData,
  centre: string | null,
  previous: ReadonlyMap<string, { x: number; y: number }>,
  tuning: GraphTuning,
): Layout {
  const layout = createLayout(data, centre, previous, tuning);
  layout.settle(openingTicks(layout.nodes.length));
  return layout;
}

class WorkerLayout implements Layout {
  readonly nodes: LayoutNode[];
  readonly links: Layout['links'];
  private readonly centre: LayoutNode | null;
  private readonly index = new Map<LayoutNode, number>();
  private latest: Float64Array | null = null;
  private reported = 1;
  /** The layout here, once the worker failed: it goes on from where the worker got to. */
  private here: Layout | null = null;
  private stopped = false;

  constructor(
    private readonly worker: Worker,
    data: GraphData,
    centre: string | null,
    previous: ReadonlyMap<string, { x: number; y: number }>,
    private readonly moved: () => void,
    private readonly tuning: GraphTuning,
  ) {
    const start = layoutStart(data, centre, previous, tuning);
    this.nodes = start.nodes;
    this.links = start.links;
    this.nodes.forEach((node, i) => this.index.set(node, i));
    worker.onmessage = (event: MessageEvent<FromLayout>) => {
      if (this.stopped || this.here) return;
      this.latest = event.data.xy;
      this.reported = event.data.alpha;
      this.moved();
    };
    this.centre = start.centre;
    const failed = () => this.fallBack(start.reused);
    worker.onerror = failed;
    worker.onmessageerror = failed;
    const numbers = startNumbers(start, (node) => this.index.get(node)!);
    this.send({ type: 'start', start: numbers, tuning }, [
      numbers.xy.buffer,
      numbers.radius.buffer,
      numbers.links.buffer,
      numbers.tags.buffer,
    ]);
  }

  private send(message: ToLayout, transfer: Transferable[] = []): void {
    if (this.stopped || this.here) return;
    try {
      this.worker.postMessage(message, transfer);
    } catch {
      this.fallBack(0);
    }
  }

  /** Goes on here, with the nodes as they are. */
  private fallBack(reused: number): void {
    if (this.stopped || this.here) return;
    this.worker.terminate();
    this.apply();
    this.here = simulateLayout(
      { nodes: this.nodes, links: this.links, centre: this.centre, reused },
      this.tuning,
    );
    this.here.reheat(Math.max(this.reported, SETTLED * 2));
    this.moved();
  }

  /** The worker's latest positions, into the nodes the page draws. */
  private apply(): void {
    const xy = this.latest;
    if (!xy || xy.length !== this.nodes.length * 2) return;
    this.latest = null;
    this.nodes.forEach((node, i) => {
      if (node.fx != null && node.fy != null) return;
      node.x = xy[2 * i]!;
      node.y = xy[2 * i + 1]!;
    });
  }

  tick(): boolean {
    if (this.here) return this.here.tick();
    this.apply();
    return this.reported >= SETTLED;
  }

  settle(steps: number): void {
    this.here?.settle(steps);
  }

  pin(node: LayoutNode, at: { x: number; y: number } | null): void {
    if (this.here) {
      this.here.pin(node, at);
      return;
    }
    // Where the pointer is, at once; the worker's next positions agree.
    node.fx = at?.x ?? null;
    node.fy = at?.y ?? null;
    if (at) {
      node.x = at.x;
      node.y = at.y;
    }
    const index = this.index.get(node);
    if (index !== undefined) this.send({ type: 'pin', index, at });
  }

  reheat(alpha = 0.3): void {
    if (this.here) {
      this.here.reheat(alpha);
      return;
    }
    this.reported = Math.max(this.reported, alpha);
    this.send({ type: 'reheat', alpha });
  }

  get alpha(): number {
    return this.here ? this.here.alpha : this.reported;
  }

  get inWorker(): boolean {
    return this.here === null && !this.stopped;
  }

  stop(): void {
    this.stopped = true;
    this.here?.stop();
    this.worker.terminate();
  }
}
