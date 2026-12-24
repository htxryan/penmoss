/**
 * Draws the graph on a canvas (T17): one batched path for the edges, one per
 * colour for the nodes, labels only where they fit (busy nodes, the centre,
 * the hovered node's neighbours, or when zoomed in). Canvas 2D keeps 2,000
 * notes and 5,000 links at well over 30 fps without WebGL. Colours come from
 * the theme's tokens (`ThemeColors`), so light and dark both read well.
 */
import { labelScale } from '@penmoss/core/graph-tuning';
import type { LayoutNode } from './layout';

export interface ThemeColors {
  readonly background: string;
  readonly edge: string;
  readonly edgeHighlight: string;
  readonly label: string;
  readonly labelHalo: string;
  readonly focus: string;
  readonly tag: string;
  /** Node colours by group, in order; the top level uses `ungrouped`. */
  readonly groups: readonly string[];
  readonly ungrouped: string;
  /** The label font family (the app's). */
  readonly font?: string;
}

export interface Transform {
  x: number;
  y: number;
  k: number;
}

export interface DrawState {
  readonly transform: Transform;
  readonly hovered: LayoutNode | null;
  readonly focused: LayoutNode | null;
  readonly centre: string | null;
  /** Ids next to the hovered or focused node (and it). */
  readonly neighbours: ReadonlySet<string> | null;
  /** The Display sliders (PEN-379): links' width and how soon labels show, 1 each by default. */
  readonly display?: { readonly linkThickness: number; readonly textFade: number };
}

/** The part of CanvasRenderingContext2D the renderer uses (tests pass a recorder). */
export type Context2D = Pick<
  CanvasRenderingContext2D,
  | 'setTransform'
  | 'fillRect'
  | 'beginPath'
  | 'moveTo'
  | 'lineTo'
  | 'arc'
  | 'rect'
  | 'stroke'
  | 'fill'
  | 'fillText'
  | 'strokeText'
  | 'measureText'
> & {
  fillStyle: CanvasRenderingContext2D['fillStyle'];
  strokeStyle: CanvasRenderingContext2D['strokeStyle'];
  lineWidth: number;
  globalAlpha: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  lineJoin: CanvasLineJoin;
};

const LABEL_FONT = '500 11.5px system-ui, -apple-system, "Segoe UI", sans-serif';
const MAX_LABEL = 30;

/**
 * Colour of a node: its colour group's (PEN-379), else its folder's, by the folder's index in
 * `groups` (stable order). A link to a missing note is as faint as a link; a tag or a file, muted.
 */
export function colourOf(
  node: LayoutNode,
  groups: readonly (string | null)[],
  colors: ThemeColors,
): string {
  if (node.node.kind === 'tag' || node.node.kind === 'attachment') return colors.tag;
  if (node.node.kind === 'unresolved') return colors.edge;
  if (node.node.colour !== undefined) {
    return node.node.colour === null
      ? colors.ungrouped
      : (colors.groups[node.node.colour % colors.groups.length] ?? colors.ungrouped);
  }
  if (node.node.group === null) return colors.ungrouped;
  const index = groups.indexOf(node.node.group);
  return colors.groups[index % colors.groups.length] ?? colors.ungrouped;
}

/** A note's dot smaller than this (its radius on screen) is a square of its area: half the paint. */
const DOT_AS_SQUARE = 1.2;
const ROUND_TO_SQUARE = Math.sqrt(Math.PI);
/**
 * How many links and dots go in one path. A path is painted as one shape, whose every line is
 * weighed against the others it crosses: 30,000 long links in one took 6.5 s, in fives 0.5 s.
 */
const LINKS_A_PATH = 5;
const DOTS_A_PATH = 500;
/** Links that would cover the canvas more times over than this are thinned: more look the same. */
const COVERS = 2;

export function drawGraph(
  ctx: Context2D,
  size: { width: number; height: number; ratio: number },
  nodes: readonly LayoutNode[],
  links: readonly { source: LayoutNode; target: LayoutNode }[],
  groups: readonly (string | null)[],
  colors: ThemeColors,
  state: DrawState,
): void {
  const { width, height, ratio } = size;
  const { x, y, k } = state.transform;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = colors.background;
  ctx.fillRect(0, 0, width, height);
  ctx.setTransform(ratio * k, 0, 0, ratio * k, ratio * x, ratio * y);

  const near = state.neighbours;
  // Only what can show (A1794): zoomed into a graph of 10,000 notes, stroking every link and
  // filling every node, nearly all of them far outside the canvas, took 100 ms a frame.
  const view = viewBox(width, height, state.transform);
  // Links, then the highlighted ones on top. Their colour is mixed with the background's, not seen
  // through, so that a crossing between two paths is no darker than one within a path.
  const thickness = state.display?.linkThickness ?? 1;
  ctx.lineWidth = thickness / k;
  ctx.strokeStyle = colors.edge;
  ctx.strokeStyle = `color-mix(in srgb, ${colors.edge} ${near ? 25 : 80}%, ${colors.background})`;
  let batched = 0;
  ctx.beginPath();
  for (const link of drawnLinks(links, view, (COVERS * width * height) / (thickness * k))) {
    ctx.moveTo(link.source.x, link.source.y);
    ctx.lineTo(link.target.x, link.target.y);
    if (++batched % LINKS_A_PATH > 0) continue;
    ctx.stroke();
    ctx.beginPath();
  }
  ctx.stroke();
  const active = state.hovered ?? state.focused;
  if (active) {
    ctx.globalAlpha = 1;
    ctx.strokeStyle = colors.edgeHighlight;
    ctx.lineWidth = (1.6 * thickness) / k;
    ctx.beginPath();
    for (const link of links) {
      if (link.source !== active && link.target !== active) continue;
      ctx.moveTo(link.source.x, link.source.y);
      ctx.lineTo(link.target.x, link.target.y);
    }
    ctx.stroke();
  }

  // Nodes, batched by colour; dimmed when another node is highlighted.
  const byColour = new Map<string, LayoutNode[]>();
  for (const node of nodes) {
    const colour = colourOf(node, groups, colors);
    (byColour.get(colour) ?? byColour.set(colour, []).get(colour)!).push(node);
  }
  for (const pass of near ? ['dim', 'lit'] : ['all']) {
    for (const [colour, group] of byColour) {
      ctx.fillStyle = colour;
      ctx.globalAlpha = pass === 'dim' ? 0.2 : 1;
      batched = 0;
      ctx.beginPath();
      for (const node of group) {
        if (
          node.x + node.radius < view.left ||
          node.x - node.radius > view.right ||
          node.y + node.radius < view.top ||
          node.y - node.radius > view.bottom
        ) {
          continue;
        }
        const lit = !near || near.has(node.node.id);
        if ((pass === 'dim' && lit) || (pass === 'lit' && !lit)) continue;
        if (node.node.kind === 'tag' || node.node.kind === 'attachment') {
          ctx.moveTo(node.x + node.radius, node.y);
          ctx.rect(node.x - node.radius, node.y - node.radius, node.radius * 2, node.radius * 2);
        } else if (node.radius * k < DOT_AS_SQUARE) {
          const side = node.radius * ROUND_TO_SQUARE;
          ctx.rect(node.x - side / 2, node.y - side / 2, side, side);
        } else {
          ctx.moveTo(node.x + node.radius, node.y);
          ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
        }
        if (++batched % DOTS_A_PATH > 0) continue;
        ctx.fill();
        ctx.beginPath();
      }
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  // Rings: the centre of a local graph, and the keyboard focus.
  for (const [node, colour, width] of [
    [nodes.find((n) => n.node.id === state.centre) ?? null, colors.label, 2],
    [state.focused, colors.focus, 3],
  ] as const) {
    if (!node) continue;
    ctx.strokeStyle = colour;
    ctx.lineWidth = width / k;
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.radius + 3 / k, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Labels, at a constant size on screen: the highlighted nodes, and the busiest
  // nodes in view (more of them as you zoom in), so a big graph stays legible.
  ctx.font = colors.font ? `500 11.5px ${colors.font}` : LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.lineJoin = 'round';
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  for (const node of labelled(nodes, state, width, height)) {
    const sx = node.x * k + x;
    const sy = (node.y + node.radius) * k + y + 3;
    const text = labelText(node);
    ctx.globalAlpha = near && !near.has(node.node.id) ? 0.3 : 1;
    ctx.strokeStyle = colors.labelHalo;
    ctx.lineWidth = 3;
    ctx.strokeText(text, sx, sy);
    ctx.fillStyle = colors.label;
    ctx.fillText(text, sx, sy);
  }
  ctx.globalAlpha = 1;
}

/** What of the graph the canvas shows, in the graph's coordinates, with a margin for rings. */
export interface ViewBox {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

function viewBox(width: number, height: number, transform: Transform): ViewBox {
  const { x, y, k } = transform;
  const margin = 8 / k;
  return {
    left: -x / k - margin,
    right: (width - x) / k + margin,
    top: -y / k - margin,
    bottom: (height - y) / k + margin,
  };
}

type Link = { readonly source: LayoutNode; readonly target: LayoutNode };

/**
 * The links to draw: those that can show, and no more line than `most` (a length in the graph's
 * own measure). Over that, the short ones stay and one in so many of the long, always the same.
 */
export function drawnLinks(links: readonly Link[], view: ViewBox, most: number): Link[] {
  // No more of a link shows than the view is across.
  const across = view.right - view.left + (view.bottom - view.top);
  const length = ({ source, target }: Link) =>
    outside(view, source, target)
      ? 0
      : Math.min(across, Math.hypot(source.x - target.x, source.y - target.y));
  const lengths = links.map(length);
  const total = lengths.reduce((sum, each) => sum + each, 0);
  const every = Math.ceil(total / most);
  const short = every > 1 ? most / lengths.filter((each) => each > 0).length : Infinity;
  return links.filter((_, i) => lengths[i]! > 0 && (lengths[i]! <= short || i % every === 0));
}

/** Whether a link cannot cross the view: both its ends beyond the same edge of it. */
function outside(
  view: ViewBox,
  a: { readonly x: number; readonly y: number },
  b: { readonly x: number; readonly y: number },
): boolean {
  return (
    (a.x < view.left && b.x < view.left) ||
    (a.x > view.right && b.x > view.right) ||
    (a.y < view.top && b.y < view.top) ||
    (a.y > view.bottom && b.y > view.bottom)
  );
}

/** Every node is labelled in a graph this small. */
const LABEL_ALL = 60;

/** The nodes to label, in drawing order. */
export function labelled(
  nodes: readonly LayoutNode[],
  state: DrawState,
  width: number,
  height: number,
): LayoutNode[] {
  const { x, y, k } = state.transform;
  const near = state.neighbours;
  const inView = (node: LayoutNode) => {
    const sx = node.x * k + x;
    const sy = node.y * k + y;
    return sx > -80 && sx < width + 80 && sy > -20 && sy < height + 20;
  };
  const must = (node: LayoutNode) =>
    node === state.focused || node === state.hovered || node.node.id === state.centre;
  const shown: LayoutNode[] = [];
  const others: LayoutNode[] = [];
  for (const node of nodes) {
    if (must(node)) shown.push(node);
    else if ((near ? near.has(node.node.id) : true) && inView(node)) others.push(node);
  }
  // The Text Fade Threshold: fewer labels the higher it is, more the lower.
  const scale = labelScale(state.display?.textFade ?? 1);
  others.sort((a, b) => b.node.degree - a.node.degree);
  const all = near !== null || nodes.length <= LABEL_ALL * scale;
  const cap = all ? others.length : Math.round((k >= 2.5 ? 400 : k >= 1.2 ? 120 : 40) * scale);
  return [...clear(others, shown, state.transform, cap), ...shown];
}

/** A label's size on screen, near enough to tell whether two would lie over each other. */
const LABEL_CHAR = 6;
const LABEL_HEIGHT = 13;

/** The label drawn for a node: a long name is cut. */
function labelText(node: LayoutNode): string {
  const { label } = node.node;
  return label.length > MAX_LABEL ? `${label.slice(0, MAX_LABEL - 1)}…` : label;
}

/**
 * Those of `nodes` whose names lie over no other's, the earlier (busier) one kept: names drawn
 * over each other can't be read, in a phone on its side above all. Zooming in parts them, so the
 * rest show then. The names in `first` are always drawn, so the others make way for them. At most
 * `cap` are kept.
 */
function clear(
  nodes: readonly LayoutNode[],
  first: readonly LayoutNode[],
  { x, y, k }: Transform,
  cap: number,
): LayoutNode[] {
  // Placed names by the row they start in, so each is compared only with those beside it.
  const rows = new Map<number, Array<{ left: number; right: number; top: number }>>();
  const place = (node: LayoutNode, always: boolean): boolean => {
    const half = (labelText(node).length * LABEL_CHAR) / 2;
    const centre = node.x * k + x;
    const top = (node.y + node.radius) * k + y;
    const box = { left: centre - half, right: centre + half, top };
    const row = Math.floor(top / LABEL_HEIGHT);
    if (!always) {
      for (const at of [row - 1, row, row + 1]) {
        for (const other of rows.get(at) ?? []) {
          if (
            box.left < other.right &&
            box.right > other.left &&
            Math.abs(top - other.top) < LABEL_HEIGHT
          ) {
            return false;
          }
        }
      }
    }
    (rows.get(row) ?? rows.set(row, []).get(row)!).push(box);
    return true;
  };
  for (const node of first) place(node, true);
  const kept: LayoutNode[] = [];
  for (const node of nodes) {
    if (kept.length >= cap) break;
    if (place(node, false)) kept.push(node);
  }
  return kept;
}

/** The node under a point in graph coordinates (within its radius plus `slop`), or null. */
export function nodeAt(
  nodes: readonly LayoutNode[],
  point: { x: number; y: number },
  slop: number,
): LayoutNode | null {
  let best: LayoutNode | null = null;
  let bestDistance = Infinity;
  for (const node of nodes) {
    const dx = node.x - point.x;
    const dy = node.y - point.y;
    const distance = Math.sqrt(dx * dx + dy * dy) - node.radius;
    if (distance <= slop && distance < bestDistance) {
      best = node;
      bestDistance = distance;
    }
  }
  return best;
}

/** The nearest node from `from` in a direction (arrow keys), or null. */
export function nodeInDirection(
  nodes: readonly LayoutNode[],
  from: LayoutNode,
  direction: 'left' | 'right' | 'up' | 'down',
): LayoutNode | null {
  let best: LayoutNode | null = null;
  let bestScore = Infinity;
  for (const node of nodes) {
    if (node === from) continue;
    const dx = node.x - from.x;
    const dy = node.y - from.y;
    const along =
      direction === 'left' ? -dx : direction === 'right' ? dx : direction === 'up' ? -dy : dy;
    const across = direction === 'left' || direction === 'right' ? Math.abs(dy) : Math.abs(dx);
    if (along <= 0) continue;
    // Prefer nodes straight ahead: sideways distance counts double.
    const score = along + across * 2;
    if (score < bestScore) {
      best = node;
      bestScore = score;
    }
  }
  return best;
}

/** A transform that fits every node in the view, with padding. */
export function fitTransform(
  nodes: readonly LayoutNode[],
  width: number,
  height: number,
  padding = 60,
): Transform {
  if (nodes.length === 0) return { x: width / 2, y: height / 2, k: 1 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    minX = Math.min(minX, node.x);
    maxX = Math.max(maxX, node.x);
    minY = Math.min(minY, node.y);
    maxY = Math.max(maxY, node.y);
  }
  const k = Math.min(
    2.5,
    Math.max(
      0.05,
      Math.min(width / (maxX - minX + padding * 2), height / (maxY - minY + padding * 2)),
    ),
  );
  return { k, x: width / 2 - ((minX + maxX) / 2) * k, y: height / 2 - ((minY + maxY) / 2) * k };
}
