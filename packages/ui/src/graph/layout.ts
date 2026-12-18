/**
 * Force-directed layout (T17) with d3-force: Barnes–Hut many-body repulsion
 * (O(n log n), so 2,000 notes stay interactive), springs along links and a
 * gentle pull to the centre. Loaded with the graph view, never with the app
 * shell. The renderer reads node positions after each tick.
 */
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import { DEFAULT_GRAPH_TUNING, type GraphTuning } from '@penmoss/core/graph-tuning';
import type { GraphData, GraphNode } from './model';

export interface LayoutNode extends SimulationNodeDatum {
  readonly node: GraphNode;
  /** Drawn radius, from the node's degree. */
  readonly radius: number;
  x: number;
  y: number;
}

type LayoutLink = SimulationLinkDatum<LayoutNode> & { readonly tag: boolean };

export interface Layout {
  readonly nodes: LayoutNode[];
  readonly links: Array<{ source: LayoutNode; target: LayoutNode; tag: boolean }>;
  /** Advances the simulation one step; false once it has settled. */
  tick(): boolean;
  /** Runs `count` steps at once (before the first frame). */
  settle(count: number): void;
  /** Pins a node (dragging) or releases it (null). */
  pin(node: LayoutNode, at: { x: number; y: number } | null): void;
  /** Wakes the simulation (after a drag). */
  reheat(alpha?: number): void;
  readonly alpha: number;
  /** Whether a worker moves the nodes (`worker-layout.ts`); otherwise this page does. */
  readonly inWorker?: boolean;
  stop(): void;
}

const radiusOf = (node: GraphNode, size: number) =>
  (node.kind !== 'note' ? 3.5 : 4 + Math.min(10, Math.sqrt(node.degree) * 2.2)) * size;

/** Each node's start and the links between them, as a layout begins. */
export interface LayoutStart {
  readonly nodes: LayoutNode[];
  readonly links: Layout['links'];
  /** How many nodes start where they were in the last layout. */
  readonly reused: number;
}

/**
 * Where each node starts: where it was (`previous`, after a filter change, so the graph shifts
 * instead of starting over), the centre for the local graph's note, else on a sunflower spiral.
 * The same for the same input, so a layout in a worker (`worker-layout.ts`) starts where this
 * page's does.
 */
export function layoutStart(
  data: GraphData,
  centre: string | null = null,
  previous?: ReadonlyMap<string, { x: number; y: number }>,
  tuning: GraphTuning = DEFAULT_GRAPH_TUNING,
): LayoutStart {
  let reused = 0;
  const nodes: LayoutNode[] = data.nodes.map((node, i) => {
    const before = previous?.get(node.id);
    if (before) reused++;
    // A sunflower spiral start: no overlaps, so the first ticks are calm.
    const angle = i * 2.399963;
    const r = 12 * Math.sqrt(i + 1);
    const at =
      node.id === centre
        ? { x: 0, y: 0 }
        : before
          ? { x: before.x, y: before.y }
          : { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
    return { node, radius: radiusOf(node, tuning.nodeSize), ...at };
  });
  const byId = new Map(nodes.map((node) => [node.node.id, node]));
  const links = data.edges.map((edge) => ({
    source: byId.get(edge.source)!,
    target: byId.get(edge.target)!,
    tag: edge.tag,
  }));
  return { nodes, links, reused };
}

/**
 * A layout of `start`'s nodes, moving them in place. `tuning`'s forces scale Penmoss's own
 * (PEN-379's sliders): the pull to the middle, the push apart, a link's pull and its length.
 */
export function simulateLayout(
  start: LayoutStart,
  centre: string | null = null,
  tuning: GraphTuning = DEFAULT_GRAPH_TUNING,
): Layout {
  const { nodes, reused } = start;
  const count = nodes.length;
  const links = start.links as LayoutLink[];
  const simulation: Simulation<LayoutNode, LayoutLink> = forceSimulation(nodes)
    .alphaDecay(count > 800 ? 0.035 : 0.025)
    .force(
      'charge',
      forceManyBody<LayoutNode>()
        .strength((count > 800 ? -45 : -90) * tuning.repelForce)
        .theta(0.9)
        .distanceMax(600),
    )
    .force(
      'link',
      forceLink<LayoutNode, LayoutLink>(links)
        .distance((link) => (link.tag ? 30 : 46) * tuning.linkDistance)
        .strength(Math.min(1, 0.35 * tuning.linkForce)),
    )
    .force('collide', forceCollide<LayoutNode>((node) => node.radius + 2).iterations(1))
    .force('x', forceX<LayoutNode>(0).strength(0.04 * tuning.centreForce))
    .force('y', forceY<LayoutNode>(0).strength(0.04 * tuning.centreForce))
    .stop();
  // Mostly known positions: a gentler start.
  if (count > 0 && reused / count > 0.5) simulation.alpha(0.4);
  const central = centre === null ? undefined : nodes.find((node) => node.node.id === centre);
  if (central) {
    central.fx = 0;
    central.fy = 0;
  }
  const settled = () => simulation.alpha() < simulation.alphaMin();
  return {
    nodes,
    links: start.links,
    tick() {
      if (settled()) return false;
      simulation.tick();
      return true;
    },
    settle(steps) {
      for (let i = 0; i < steps && !settled(); i++) simulation.tick();
    },
    pin(node, at) {
      node.fx = at?.x ?? (node.node.id === centre ? 0 : null);
      node.fy = at?.y ?? (node.node.id === centre ? 0 : null);
    },
    reheat(alpha = 0.3) {
      simulation.alpha(Math.max(simulation.alpha(), alpha));
    },
    get alpha() {
      return simulation.alpha();
    },
    stop: () => simulation.stop(),
  };
}

/**
 * @param previous where nodes were in the last layout (after a filter
 * change): they start there, so the graph shifts instead of starting over.
 */
export function createLayout(
  data: GraphData,
  centre: string | null = null,
  previous?: ReadonlyMap<string, { x: number; y: number }>,
  tuning: GraphTuning = DEFAULT_GRAPH_TUNING,
): Layout {
  return simulateLayout(layoutStart(data, centre, previous, tuning), centre, tuning);
}
