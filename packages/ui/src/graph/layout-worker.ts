/**
 * The graph's force layout off the page's thread (A1794): `worker-layout.ts` starts it. Each
 * step's positions go back as they are made, and between steps the worker takes the page's
 * messages (a node held or let go), so dragging stays live while the layout moves.
 */
import { layoutStart, simulateLayout, type Layout } from './layout';
import type { FromLayout, ToLayout } from './layout-protocol';

let layout: Layout | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

const post = (message: FromLayout) =>
  (self as unknown as Worker).postMessage(message, [message.xy.buffer]);

function positions(of: Layout): FromLayout {
  const xy = new Float64Array(of.nodes.length * 2);
  of.nodes.forEach((node, i) => {
    xy[2 * i] = node.x;
    xy[2 * i + 1] = node.y;
  });
  return { type: 'positions', xy, alpha: of.alpha };
}

function step(): void {
  timer = null;
  if (!layout) return;
  const moving = layout.tick();
  post(positions(layout));
  if (moving) run();
}

/** The next step, after any message waiting. */
function run(): void {
  timer ??= setTimeout(step, 0);
}

self.onmessage = (event: MessageEvent<ToLayout>) => {
  const message = event.data;
  if (message.type === 'start') {
    layout = simulateLayout(
      layoutStart(message.data, message.centre, new Map(message.previous), message.tuning),
      message.centre,
      message.tuning,
    );
    run();
    return;
  }
  if (!layout) return;
  if (message.type === 'pin') {
    const node = layout.nodes[message.index];
    if (!node) return;
    layout.pin(node, message.at);
    if (message.at) {
      node.x = message.at.x;
      node.y = message.at.y;
    }
  } else {
    layout.reheat(message.alpha);
  }
  run();
};
