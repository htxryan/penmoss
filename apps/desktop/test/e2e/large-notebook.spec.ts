import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  GitNotebookEngine,
  MemorySecrets,
  MemoryStorage,
  NotebookOps,
} from '@penmoss/git-notebook';
import { NodeGitTransport } from '@penmoss/git-notebook/node';
import { ISOLATED } from '@penmoss/git-notebook/testing/git';
import {
  bareRepository,
  collectErrors,
  dataDir,
  firstRunPasteUrl,
  go,
  launch,
  mainBounds,
  notebookSection,
  removeDataDirs,
  repositoryFiles,
  type Launched,
} from './support';

// PEN-285 in the Mac app, from `app://`: a notebook of 600 notes. Its graph is laid out in a
// worker (A1794), the app's own script under the app's CSP; its tree draws only the rows that
// show (A1793); and after a restart its notes, read from summaries without decoding (A1792), are
// all there and still sync both ways.

const NOTES = 600;
const opened: Launched[] = [];

test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
});
test.afterAll(() => removeDataDirs());

/** A bare repository holding a notebook of `count` notes in a ring of links, pushed by another device. */
async function seed(count: number): Promise<string> {
  const remote = bareRepository();
  const transport = new NodeGitTransport({
    gitDir: join(dataDir(), 'seed.git'),
    remote: `file://${remote}`,
    branch: 'main',
    root: '',
    author: { name: 'Seed', email: 'seed@example.invalid' },
    sign: false,
    env: { ...ISOLATED },
  });
  await transport.init();
  const engine = await GitNotebookEngine.open({
    transport,
    storage: new MemoryStorage(),
    secrets: new MemorySecrets(),
    writer: { kind: 'device', label: 'Seed' },
    create: { id: '01JD2Z7Q8R4T6Y8W0E2R4T6Y99', name: 'Large' },
  });
  const ops = new NotebookOps(engine);
  for (let i = 0; i < count; i++) {
    ops.createNote({
      title: `Note ${String(i).padStart(3, '0')}`,
      markdown: `About [[Note ${String((i + 1) % count).padStart(3, '0')}]] and [[Note ${String((i * 7) % count).padStart(3, '0')}]].`,
    });
  }
  await engine.sync();
  return remote;
}

async function start(userData?: string): Promise<Launched> {
  const launched = await launch(userData ? { userData } : {});
  opened.push(launched);
  await mainBounds(launched.app, { x: 0, y: 0, width: 1200, height: 800 });
  return launched;
}

const tree = (launched: Launched) => launched.page.getByRole('tree', { name: 'Folders and notes' });

test('a large notebook: the graph in a worker, the tree drawn in part, a restart', async () => {
  test.setTimeout(300_000);
  const remote = await seed(NOTES);
  const first = await start();
  const errors = collectErrors(first.page, false);
  await firstRunPasteUrl(first.page, `file://${remote}`);
  await expect(notebookSection(first.page, 'Large')).toBeVisible({ timeout: 120_000 });
  // Every note is in the tree, and only the rows around what shows are drawn.
  await expect(tree(first).getByRole('treeitem', { name: 'Note 000' })).toBeVisible({
    timeout: 120_000,
  });
  await expect
    .poll(
      () =>
        tree(first).evaluate((element) => {
          const row = element.querySelector('[role="treeitem"]')!;
          return element.getBoundingClientRect().height / row.getBoundingClientRect().height;
        }),
      { timeout: 120_000 },
    )
    // All of them, not only the first 500 a first launch shows (A2004).
    .toBeGreaterThan(NOTES - 0.1);
  expect(await tree(first).getByRole('treeitem').count()).toBeLessThan(200);

  // The graph: laid out by the worker from `app://`, it settles with every note placed.
  await go(first.page, '/graph');
  const canvas = first.page.getByTestId('graph-canvas');
  await expect(canvas).toBeVisible();
  /** What the canvas reports of its graph (`penmossGraph`, the web suite's inspector). */
  const graph = (key: 'nodeCount' | 'inWorker' | 'settled') =>
    canvas.evaluate(
      (element, name) =>
        (element as unknown as { penmossGraph: Record<string, number | boolean> }).penmossGraph[
          name
        ],
      key,
    );
  await expect.poll(() => graph('nodeCount')).toBeGreaterThanOrEqual(NOTES);
  expect(await graph('inWorker')).toBe(true);
  await expect.poll(() => graph('settled'), { timeout: 60_000 }).toBe(true);
  expect(errors).toEqual([]);

  // A restart: the notes come back from what the engine stored, and a change still goes out.
  const { userData } = first;
  await first.app.close();
  opened.splice(opened.indexOf(first), 1);
  const again = await start(userData);
  await expect(tree(again).getByRole('treeitem', { name: 'Note 000' })).toBeVisible({
    timeout: 120_000,
  });
  await go(again.page, '/');
  await tree(again).getByRole('treeitem', { name: 'Note 000' }).click();
  const title = again.page.getByTestId('note-title');
  await expect(title).toHaveValue('Note 000');
  await title.fill('Note 000 renamed');
  await title.press('Enter');
  await expect
    .poll(() => repositoryFiles(remote).includes('Note 000 renamed.md'), { timeout: 120_000 })
    .toBe(true);
});
