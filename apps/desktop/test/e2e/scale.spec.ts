import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { budget } from '../../../../scripts/budget.mjs';
import {
  body,
  collectErrors,
  firstRunPasteUrl,
  go,
  launch,
  mainBounds,
  NEW_NOTE,
  notebookSection,
  removeDataDirs,
  repositoryFile,
  type Launched,
} from './support';

// What a big notebook costs the Mac app itself: the Scale workflow (docs/ci.md, section 1) runs it
// on a generated notebook ($PENMOSS_SCALE_REPO), never the suite. The window's own steps are
// measured in Chromium (apps/web/test/e2e/scale.spec.ts); this is what only the app has: its
// processes and their memory, a launch from what it stored, a push by git, and quitting.

const REPO = process.env['PENMOSS_SCALE_REPO'] ?? '';
const NOTES = Number(process.env['PENMOSS_SCALE_NOTES'] ?? 0);
const FIRST_OPEN = 25 * 60_000;
const STEP = 3 * 60_000;

test.skip(!REPO, 'only with a generated notebook');
test.afterAll(() => removeDataDirs());

const report = (what: string, value: number, unit?: string) =>
  budget(`scale ${NOTES}: Mac app, ${what}`, value, null, unit ? { unit } : {});

const tree = ({ page }: Launched) => page.getByRole('tree', { name: 'Folders and notes' });
const rows = (launched: Launched) => tree(launched).getByRole('treeitem').first();
const synced = ({ page }: Launched) =>
  page.locator('[data-testid="section-sync"][data-state="synced"][data-pending="0"]');

/** Each process's memory, and the longest the main process (menus, windows) could not answer. */
async function processes({ app }: Launched, when: string): Promise<void> {
  const { memory, gap } = await app.evaluate(({ app: electron }) => ({
    memory: electron.getAppMetrics().map((each) => ({
      name: each.name ?? each.serviceName ?? each.type,
      mb: each.memory.workingSetSize / 1000,
    })),
    gap: (globalThis as unknown as { longestGap?: number }).longestGap ?? 0,
  }));
  for (const { name, mb } of memory) console.log(`[scale] ${when}: ${name} ${mb.toFixed(0)} MB`);
  report(
    `memory of every process ${when}`,
    memory.reduce((sum, { mb }) => sum + mb, 0),
    'MB',
  );
  report(`main process's longest pause, ${when}`, gap);
}

const watchMain = ({ app }: Launched) =>
  app.evaluate(() => {
    const at = globalThis as unknown as { longestGap: number };
    at.longestGap = 0;
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      at.longestGap = Math.max(at.longestGap, now - last - 20);
      last = now;
    }, 20);
  });

async function start(userData?: string): Promise<Launched> {
  // Not the workflow's own room for Node: the app runs with what it gives itself.
  const env = { NODE_OPTIONS: '' };
  const launched = await launch(userData ? { userData, env } : { env });
  await watchMain(launched);
  await mainBounds(launched.app, { x: 0, y: 0, width: 1280, height: 800 });
  return launched;
}

test('the Mac app on a big notebook @perf', async () => {
  test.setTimeout(2 * FIRST_OPEN);
  test.skip(!existsSync(REPO), `no notebook at ${REPO}`);
  const shot = (launched: Launched, name: string) =>
    launched.page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  const timed = async (what: string, run: () => Promise<unknown>) => {
    const from = performance.now();
    await run();
    report(what, performance.now() - from);
  };

  const first = await start();
  const errors = collectErrors(first.page, false);
  await timed('first open, until the tree shows', async () => {
    await firstRunPasteUrl(first.page, `file://${REPO}`);
    await expect(notebookSection(first.page, 'Scale')).toBeVisible({ timeout: FIRST_OPEN });
    await expect(rows(first)).toBeVisible({ timeout: FIRST_OPEN });
  });
  await shot(first, 'first-notes');
  await timed('first open, from then until all is synced', () =>
    expect(synced(first)).toBeAttached({ timeout: FIRST_OPEN }),
  );
  await shot(first, 'first-synced');
  await processes(first, 'after the first sync');
  await timed('quit', () => first.app.close());

  let again!: Launched;
  await timed('launched again, until the tree shows', async () => {
    again = await start(first.userData);
    await expect(rows(again)).toBeVisible({ timeout: STEP });
  });
  errors.push(...again.errors);
  await expect(synced(again)).toBeAttached({ timeout: STEP });

  const { page } = again;
  const notes = tree(again).locator('[data-key^="note:"]');
  await timed('open a note', async () => {
    await notes.nth(1).click();
    await expect(page.locator('[data-testid="note-view"][data-ready="true"]')).toBeVisible();
  });
  await shot(again, 'note');

  await timed('make a note', async () => {
    await page.keyboard.press(NEW_NOTE);
    await expect(page.getByTestId('note-title')).toBeFocused({ timeout: STEP });
  });
  await page.keyboard.type('Typed in the Mac app');
  await page.keyboard.press('Enter');
  await page.keyboard.type('We walked along the river past the old mill.');
  await expect(body(page)).toContainText('past the old mill.');
  const pushed = () => {
    try {
      return repositoryFile(REPO, 'Typed in the Mac app.md');
    } catch {
      return ''; // not there yet
    }
  };
  await timed('from the last key until git has the note', () =>
    expect.poll(pushed, { timeout: STEP }).toContain('past the old mill.'),
  );
  await shot(again, 'new-note');

  for (const [name, path, shown] of [
    ['Tasks', '/tasks', 'main h1, main h2'],
    ['Tags', '/tags', 'main h1, main h2'],
    ['Graph', '/graph', '[data-testid="graph-canvas"]'],
  ] as const) {
    await timed(`open ${name}`, async () => {
      await go(page, path);
      await page.waitForFunction((to) => location.pathname === to, path);
      await expect(page.locator(shown).first()).toBeVisible({ timeout: STEP });
    });
    await page.waitForTimeout(3000);
    await shot(again, name.toLowerCase());
  }

  await page.keyboard.press('ControlOrMeta+Shift+KeyF');
  const search = page.getByTestId('search');
  await timed('search a rare word', async () => {
    await search.getByRole('combobox', { name: 'Search notes' }).fill('quizzical0');
    await expect(search.getByRole('option').first()).toBeVisible({ timeout: STEP });
  });
  await shot(again, 'search');
  await processes(again, 'at the end');
  await timed('quit again', () => again.app.close());
  expect(errors).toEqual([]);
});
