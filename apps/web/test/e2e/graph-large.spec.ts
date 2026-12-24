import { expect, test, type Page } from './fixtures';
import { collectErrors } from './support/app';

// A1794: a graph of thousands of notes is laid out in a worker. The page never waits for it:
// it shows at once, moves into place at the display's rate, and a click, a drag and the keys
// work while it moves and once it has settled. The real graph view on the perf page.

interface Inspector {
  readonly settled: boolean;
  readonly inWorker: boolean;
  readonly nodeCount: number;
  positionOf(id: string): { x: number; y: number } | null;
}

const inspect = <T>(page: Page, read: (graph: Inspector) => T) =>
  page.getByTestId('graph-canvas').evaluate((element, source) => {
    const graph = (element as unknown as { penmossGraph: Inspector }).penmossGraph;
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    return (new Function('graph', `return (${source})(graph)`) as (g: Inspector) => T)(graph);
  }, read.toString());

async function pointOf(page: Page, id: string) {
  const box = (await page.getByTestId('graph-canvas').boundingBox())!;
  const at = await page
    .getByTestId('graph-canvas')
    .evaluate(
      (element, node) =>
        (element as unknown as { penmossGraph: Inspector }).penmossGraph.positionOf(node),
      id,
    );
  return at && { x: box.x + at.x, y: box.y + at.y };
}

async function open(page: Page, notes: number) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    const w = window as unknown as { longTasks: number[] };
    w.longTasks = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) w.longTasks.push(entry.duration);
    }).observe({ type: 'longtask', buffered: true });
  });
  await page.goto(`/test/perf/graph.html?notes=${notes}&links=${notes * 3}`);
  await expect(page.getByTestId('graph-canvas')).toBeVisible();
  await expect.poll(() => inspect(page, (graph) => graph.nodeCount)).toBe(notes);
}

test('a graph of 10,000 notes opens at once and settles, laid out in a worker @perf', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await open(page, 10_000);
  expect(await inspect(page, (graph) => graph.inWorker)).toBe(true);
  await expect.poll(() => inspect(page, (graph) => graph.settled), { timeout: 60_000 }).toBe(true);
  // The page was never held up for the layout: no task as long as one step at this size.
  const longest = await page.evaluate(() =>
    Math.max(0, ...(window as unknown as { longTasks: number[] }).longTasks),
  );
  expect(longest).toBeLessThan(400);
  // Every node has a place on the canvas.
  expect(await pointOf(page, 'n9999')).not.toBeNull();
  expect(errors).toEqual([]);
});

test('a big graph’s nodes move by drag and open by click and by the keys', async ({ page }) => {
  // It settles twice, each allowed as long as a busy machine takes.
  test.setTimeout(150_000);
  const errors = collectErrors(page);
  await open(page, 2000);
  expect(await inspect(page, (graph) => graph.inWorker)).toBe(true);
  await expect.poll(() => inspect(page, (graph) => graph.settled), { timeout: 60_000 }).toBe(true);
  // A node dragged wakes the layout, and is held under the pointer while the rest move.
  const start = (await pointOf(page, 'n10'))!;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const to = { x: start.x + 120, y: start.y + 80 };
  await page.mouse.move(to.x, to.y, { steps: 8 });
  expect(await inspect(page, (graph) => graph.settled)).toBe(false);
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(60);
    const held = (await pointOf(page, 'n10'))!;
    expect(Math.hypot(held.x - to.x, held.y - to.y)).toBeLessThan(3);
  }
  // The layout settles around it, and let go then, it stays where it was dropped. (Let go sooner,
  // its links pull it back by as many steps as are left, which is a matter of the machine's speed.)
  await expect.poll(() => inspect(page, (graph) => graph.settled), { timeout: 60_000 }).toBe(true);
  await page.mouse.up();
  await page.waitForTimeout(200);
  expect(await inspect(page, (graph) => graph.settled)).toBe(true);
  const dropped = (await pointOf(page, 'n10'))!;
  expect(Math.hypot(dropped.x - to.x, dropped.y - to.y)).toBeLessThan(3);
  // A click opens a node.
  const target = (await pointOf(page, 'n42'))!;
  await page.mouse.click(target.x, target.y);
  await expect(page).toHaveTitle('opened n42');
  // The keys: Home picks the busiest note, the arrows walk from it, Enter opens.
  await page.getByTestId('graph-canvas').focus();
  await page.keyboard.press('Home');
  await expect(page.getByTestId('graph-announcement')).toContainText(/Note \d+, \d+ links/);
  const first = await page.getByTestId('graph-announcement').textContent();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('graph-announcement')).not.toHaveText(first!);
  await page.keyboard.press('Enter');
  await expect(page).toHaveTitle(/^opened n\d+$/);
  expect(errors).toEqual([]);
});
