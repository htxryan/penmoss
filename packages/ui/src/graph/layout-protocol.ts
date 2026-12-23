/** What the graph's page and its layout worker say to each other (`worker-layout.ts`). */
import type { GraphTuning } from '@penmoss/core/graph-tuning';
import type { LayoutBody, LayoutStart } from './layout';

/**
 * A layout's start as numbers alone, handed over rather than copied: a graph of 50,000 notes sent
 * as its nodes and edges held the page for a quarter of a second.
 */
export interface StartNumbers {
  /** Every node's position, `x0 y0 x1 y1 …` in node order. */
  readonly xy: Float64Array;
  readonly radius: Float64Array;
  /** Every link's ends, `source0 target0 source1 …`, as places in node order. */
  readonly links: Uint32Array;
  /** 1 for a link to a tag, a file or a missing note. */
  readonly tags: Uint8Array;
  /** The held note's place, or -1. */
  readonly centre: number;
  readonly reused: number;
}

export function startNumbers(
  start: LayoutStart,
  indexOf: (node: LayoutStart['nodes'][number]) => number,
): StartNumbers {
  const { nodes, links } = start;
  const xy = new Float64Array(nodes.length * 2);
  const radius = new Float64Array(nodes.length);
  nodes.forEach((node, i) => {
    xy[2 * i] = node.x;
    xy[2 * i + 1] = node.y;
    radius[i] = node.radius;
  });
  const ends = new Uint32Array(links.length * 2);
  const tags = new Uint8Array(links.length);
  links.forEach((link, i) => {
    ends[2 * i] = indexOf(link.source);
    ends[2 * i + 1] = indexOf(link.target);
    tags[i] = link.tag ? 1 : 0;
  });
  return {
    xy,
    radius,
    links: ends,
    tags,
    centre: start.centre ? indexOf(start.centre) : -1,
    reused: start.reused,
  };
}

/** The start as the worker lays it out: the same nodes and links, in the same order. */
export function startOf(numbers: StartNumbers): LayoutStart<LayoutBody> {
  const { xy, radius, links, tags } = numbers;
  const nodes: LayoutBody[] = Array.from(radius, (r, i) => ({
    radius: r,
    x: xy[2 * i]!,
    y: xy[2 * i + 1]!,
  }));
  return {
    nodes,
    links: Array.from(tags, (tag, i) => ({
      source: nodes[links[2 * i]!]!,
      target: nodes[links[2 * i + 1]!]!,
      tag: tag === 1,
    })),
    centre: nodes[numbers.centre] ?? null,
    reused: numbers.reused,
  };
}

export type ToLayout =
  | { readonly type: 'start'; readonly start: StartNumbers; readonly tuning: GraphTuning }
  /** A node held where the pointer is (null: let go). */
  | { readonly type: 'pin'; readonly index: number; readonly at: { x: number; y: number } | null }
  | { readonly type: 'reheat'; readonly alpha: number };

/** Every node's position after a step, `x0 y0 x1 y1 …` in node order, and the layout's alpha. */
export interface FromLayout {
  readonly type: 'positions';
  readonly xy: Float64Array;
  readonly alpha: number;
}
