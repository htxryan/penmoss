import { describe, expect, it } from 'vitest';
import { DEFAULT_GRAPH_TUNING, type GraphTuning } from '@penmoss/core/graph-tuning';
import { createLayout, type LayoutNode } from '../src/graph/layout';
import { buildGraph, type GraphNoteInput } from '../src/graph/model';
import {
  colourOf,
  drawGraph,
  drawnLinks,
  fitTransform,
  labelled,
  nodeAt,
  nodeInDirection,
} from '../src/graph/renderer';
import { FALLBACK_THEME } from '../src/graph/theme';
import { recorder, state } from './support/graph';

// The frame-time budget over 2,000 notes is graph-render.budget.test.ts (A1244).

const at = (id: string, x: number, y: number, degree = 1): LayoutNode => ({
  node: { id, label: id, kind: 'note', group: null, degree },
  radius: 5,
  x,
  y,
});

describe('layout', () => {
  const notes: GraphNoteInput[] = [
    { id: 'a', title: 'A', group: null, tags: [], links: ['b', 'c'] },
    { id: 'b', title: 'B', group: null, tags: [], links: ['c'] },
    { id: 'c', title: 'C', group: null, tags: [], links: [] },
    { id: 'd', title: 'D', group: null, tags: [], links: [] },
  ];

  it('settles, keeps linked notes closer than unlinked ones, and pins the centre', () => {
    const layout = createLayout(buildGraph(notes, { kind: 'global' }), 'a');
    layout.settle(400);
    expect(layout.tick()).toBe(false);
    const [a, b, , d] = layout.nodes;
    expect(a).toMatchObject({ x: 0, y: 0 });
    expect(Math.hypot(a!.x - b!.x, a!.y - b!.y)).toBeLessThan(Math.hypot(a!.x - d!.x, a!.y - d!.y));
    for (const node of layout.nodes)
      expect(Number.isFinite(node.x) && Number.isFinite(node.y)).toBe(true);
  });

  it('follows the Forces and Node Size sliders (PEN-379)', () => {
    const graph = buildGraph(notes, { kind: 'global' });
    const spread = (tuning: Partial<GraphTuning>) => {
      const layout = createLayout(graph, 'a', undefined, { ...DEFAULT_GRAPH_TUNING, ...tuning });
      layout.settle(400);
      const [a, b] = layout.nodes;
      return { link: Math.hypot(a!.x - b!.x, a!.y - b!.y), radius: a!.radius };
    };
    const own = spread({});
    expect(spread({ linkDistance: 3 }).link).toBeGreaterThan(own.link * 1.5);
    expect(spread({ nodeSize: 2 }).radius).toBeCloseTo(own.radius * 2);
  });

  it('starts from previous positions', () => {
    const layout = createLayout(
      buildGraph(notes, { kind: 'global' }),
      null,
      new Map([['d', { x: 500, y: -300 }]]),
    );
    expect(layout.nodes.find((node) => node.node.id === 'd')).toMatchObject({ x: 500, y: -300 });
  });
});

describe('renderer', () => {
  it('colours nodes by top-level folder and draws labels for small graphs', () => {
    const nodes = [
      at('a', 0, 0),
      { ...at('b', 50, 0), node: { ...at('b', 0, 0).node, group: 'work' } },
    ];
    expect(colourOf(nodes[0]!, ['work'], FALLBACK_THEME)).toBe(FALLBACK_THEME.ungrouped);
    expect(colourOf(nodes[1]!, [null, 'work'], FALLBACK_THEME)).toBe(FALLBACK_THEME.groups[1]);
    const { ctx, texts } = recorder();
    drawGraph(
      ctx,
      { width: 200, height: 100, ratio: 1 },
      nodes,
      [{ source: nodes[0]!, target: nodes[1]! }],
      ['work'],
      FALLBACK_THEME,
      state(),
    );
    expect(texts.sort()).toEqual(['a', 'b']);
  });

  it('labels only the busiest nodes in view of a big graph, plus the focused one', () => {
    const nodes = Array.from({ length: 500 }, (_, i) =>
      at(`n${i}`, (i % 25) * 30, Math.floor(i / 25) * 16, i),
    );
    const quiet = nodes[3]!;
    const shown = labelled(nodes, state({ focused: quiet }), 800, 400);
    expect(shown.length).toBe(41);
    expect(shown).toContain(quiet);
    expect(shown[0]!.node.degree).toBe(499);
  });

  it('draws no name over another: the busier one stays, and zooming in brings the rest', () => {
    const nodes = [
      at('Meeting notes', 0, 0, 1),
      at('Quarterly plan', 20, 4, 5),
      at('Reading list', 0, 60, 1),
    ];
    const names = (over: Parameters<typeof state>[0]) =>
      labelled(nodes, state(over), 800, 400)
        .map((node) => node.node.id)
        .sort();
    expect(names({})).toEqual(['Quarterly plan', 'Reading list']);
    expect(names({ transform: { x: 0, y: 0, k: 5 } })).toHaveLength(3);
    // The one pointed at is always named, and the others make way for it.
    expect(names({ hovered: nodes[0]! })).toEqual(['Meeting notes', 'Reading list']);
  });

  it('labels more or fewer with the Text Fade Threshold, and draws links thicker (PEN-379)', () => {
    const nodes = Array.from({ length: 500 }, (_, i) =>
      at(`n${i}`, (i % 25) * 30, Math.floor(i / 25) * 16, i),
    );
    const count = (textFade: number) =>
      labelled(nodes, state({ display: { linkThickness: 1, textFade } }), 800, 400).length;
    expect(count(1)).toBe(40);
    expect(count(0)).toBe(160);
    expect(count(2)).toBe(10);
    const { ctx } = recorder();
    // The width of each stroke as it is made: the links' first.
    const widths: number[] = [];
    const watched = new Proxy(ctx, {
      get: (target, key) =>
        key === 'stroke'
          ? () => widths.push(target.lineWidth)
          : (Reflect.get(target, key) as unknown),
    });
    const two = [at('a', 0, 0), at('b', 50, 0)];
    const draw = (linkThickness: number) =>
      drawGraph(
        watched,
        { width: 100, height: 100, ratio: 1 },
        two,
        [{ source: two[0]!, target: two[1]! }],
        [],
        FALLBACK_THEME,
        state({ display: { linkThickness, textFade: 1 } }),
      );
    draw(1);
    draw(2.5);
    expect(widths[0]).toBe(1);
    expect(widths).toContain(2.5);
  });

  it('paints many links and dots in parts: in one shape they held the page for seconds', () => {
    const nodes = Array.from({ length: 1200 }, (_, i) => at(`n${i}`, i % 40, i / 40, 0));
    const links = nodes.slice(1, 101).map((target) => ({ source: nodes[0]!, target }));
    const { ctx, calls } = recorder();
    const size = { width: 800, height: 400, ratio: 1 };
    drawGraph(ctx, size, nodes, links, [], FALLBACK_THEME, state());
    const between = calls.join(' ').split('beginPath');
    const most = (call: string) =>
      Math.max(...between.map((part) => part.split(` ${call}`).length - 1));
    expect(most('lineTo')).toBeLessThanOrEqual(5);
    expect(most('arc')).toBeLessThanOrEqual(500);
    expect(calls.filter((call) => call === 'lineTo')).toHaveLength(100);
    expect(calls.filter((call) => call === 'arc')).toHaveLength(1200);
  });

  it('thins the long links once they cover the canvas, never the short ones', () => {
    const view = { left: 0, top: 0, right: 1000, bottom: 1000 };
    const link = (length: number, x = 0) => ({ source: at('a', x, 0), target: at('b', x, length) });
    const long = Array.from({ length: 100 }, () => link(900));
    const short = Array.from({ length: 100 }, () => link(5));
    const beyond = link(900, 5000);
    const all = [...long, ...short, beyond];
    expect(drawnLinks(all, view, 100_000)).toEqual([...long, ...short]);
    const drawn = drawnLinks(all, view, 9000);
    expect(short.every((each) => drawn.includes(each))).toBe(true);
    expect(drawn.length - short.length).toBeGreaterThan(5);
    expect(drawn.length - short.length).toBeLessThanOrEqual(10);
    // The same ones when the view moves, so none come and go.
    const moved = drawnLinks(all, { ...view, top: -10, bottom: 990 }, 9000);
    expect(moved).toEqual(drawn);
  });

  it('finds the node under a point and the nearest node in a direction', () => {
    const nodes = [
      at('a', 0, 0),
      at('b', 100, 5),
      at('c', 0, 100),
      at('d', -100, 0),
      at('e', 30, 80),
    ];
    expect(nodeAt(nodes, { x: 103, y: 4 }, 2)?.node.id).toBe('b');
    expect(nodeAt(nodes, { x: 50, y: 50 }, 2)).toBeNull();
    expect(nodeInDirection(nodes, nodes[0]!, 'right')?.node.id).toBe('b');
    expect(nodeInDirection(nodes, nodes[0]!, 'down')?.node.id).toBe('c');
    expect(nodeInDirection(nodes, nodes[0]!, 'left')?.node.id).toBe('d');
    expect(nodeInDirection(nodes, nodes[0]!, 'up')).toBeNull();
  });

  it('fits every node in the view', () => {
    const nodes = [at('a', -100, -50), at('b', 100, 50)];
    const t = fitTransform(nodes, 400, 300, 0);
    expect(t.k).toBe(2);
    expect(-100 * t.k + t.x).toBe(0);
    expect(100 * t.k + t.x).toBe(400);
  });
});
