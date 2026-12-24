import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CDPSession } from '@playwright/test';
import { budget } from '../../../../scripts/budget.mjs';
import { GitHost, macContext, PREVIEW, test, type Page } from './fixtures';
import { GRAPH, NEW_NOTE } from './keys';

// What a big notebook costs the app's window, on the production build: the Scale
// workflow (docs/ci.md, section 1) runs it on a generated notebook ($PENMOSS_SCALE_REPO, made by
// packages/git-notebook/perf/seed.perf.ts), never the suite. Each step gives how long it took to
// show and the longest time the page could not answer (its longest task).

const REPO = process.env['PENMOSS_SCALE_REPO'] ?? '';
const NOTES = Number(process.env['PENMOSS_SCALE_NOTES'] ?? 0);
/** The first open reads every note in; any later step taking this long is a failure to report. */
const FIRST_OPEN = 25 * 60_000;
const STEP = 3 * 60_000;

/** `$PENMOSS_SCALE_PROFILES`: each step's CPU profile goes there, to see where its time went. */
const PROFILES = process.env['PENMOSS_SCALE_PROFILES'];

test.skip(!REPO, 'only with a generated notebook');

const name = (what: string) => `scale ${NOTES}: window, ${what}`;

async function watchLongTasks(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { longTasks: number[] };
    w.longTasks = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) w.longTasks.push(entry.duration);
    }).observe({ type: 'longtask', buffered: true });
  });
}

const clearTasks = (page: Page) =>
  page.evaluate(() => void ((window as unknown as { longTasks: number[] }).longTasks.length = 0));
const longest = (page: Page) =>
  page.evaluate(() => Math.max(0, ...(window as unknown as { longTasks: number[] }).longTasks));

/** With `PROFILES`: what each function allocated that is still held, sampled from the start. */
let sampler: CDPSession | null = null;

async function heap(page: Page, when: string): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.collectGarbage');
  const { usedSize } = await cdp.send('Runtime.getHeapUsage');
  budget(name(`heap ${when}`), usedSize / 1e6, null, { unit: 'MB' });
  if (PROFILES) {
    const { profile } = await sampler!.send('HeapProfiler.getSamplingProfile');
    mkdirSync(PROFILES, { recursive: true });
    const file = `window-${when.replace(/\W+/g, '-')}.heapprofile`;
    writeFileSync(join(PROFILES, file), JSON.stringify(profile));
  }
  await cdp.detach();
}

test('measures the window on a big notebook @perf', async ({ browser }) => {
  test.setTimeout(2 * FIRST_OPEN);
  test.skip(!existsSync(REPO), `no notebook at ${REPO}`);
  const mac = new GitHost();
  await mac.add(`file://${REPO}`, 'Scale');
  const context = await macContext(browser, mac, {
    baseURL: PREVIEW,
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(FIRST_OPEN);
  await watchLongTasks(page);
  page.on('pageerror', (error) => console.log(`[scale] page error: ${error.message}`));

  const cdp = PROFILES ? await context.newCDPSession(page) : null;
  sampler = cdp;
  await cdp?.send('HeapProfiler.startSampling', { samplingInterval: 65_536 });
  await cdp?.send('Profiler.enable');
  await cdp?.send('Profiler.setSamplingInterval', { interval: 1000 });

  const keepProfile = async (what: string) => {
    if (!cdp || !PROFILES) return;
    const { profile } = await cdp.send('Profiler.stop');
    mkdirSync(PROFILES, { recursive: true });
    const file = `window-${what.replace(/\W+/g, '-')}.cpuprofile`;
    writeFileSync(join(PROFILES, file), JSON.stringify(profile));
  };

  const failed: string[] = [];
  /** Runs a step until `shown`, then lets the page go quiet, and reports both numbers. */
  const step = async (what: string, act: () => Promise<unknown>, shown: () => Promise<unknown>) => {
    await cdp?.send('Profiler.start');
    try {
      await clearTasks(page).catch(() => undefined);
      const start = performance.now();
      await act();
      await shown();
      budget(name(what), performance.now() - start, null);
      await page.waitForTimeout(1500);
      budget(name(`${what}, longest freeze`), await longest(page), null);
    } catch (error) {
      failed.push(what);
      await page
        .screenshot({ path: test.info().outputPath(`${what.replace(/\W+/g, '-')}.png`) })
        .catch(() => undefined);
      console.log(`[scale] FAILED ${what}: ${String(error).slice(0, 400)}`);
      await page.keyboard.press('Escape').catch(() => undefined);
    }
    await keepProfile(what);
  };
  const tree = page.getByRole('tree', { name: 'Folders and notes' });
  const rows = () => tree.getByRole('treeitem').first().waitFor();
  const synced = () =>
    page
      .locator('[data-testid="section-sync"][data-state="synced"][data-pending="0"]')
      .waitFor({ state: 'attached' });
  const ready = (title?: string) =>
    page.waitForFunction((want) => {
      const view = document.querySelector<HTMLElement>('[data-testid="note-view"]');
      const field = view?.querySelector<HTMLInputElement>('[data-testid="note-title"]');
      return view?.dataset['ready'] === 'true' && (!want || field?.value === want);
    }, title);

  await step('first open, until the tree shows', () => page.goto('/'), rows);
  await step('first open, until all is synced', () => Promise.resolve(), synced);
  await heap(page, 'after the first sync');
  page.setDefaultTimeout(STEP);
  await step('opened again, until the tree shows', () => page.reload(), rows);
  await step('opened again, until synced', () => Promise.resolve(), synced);
  await heap(page, 'opened again');

  const notes = tree.locator('[data-key^="note:"]');
  await step(
    'open a note from the tree',
    () => notes.nth(1).click(),
    () => ready(),
  );
  await step(
    'open another note',
    () => notes.nth(3).click(),
    () => ready(),
  );
  await step(
    'open Backlinks',
    () => page.getByTestId('note-tab-backlinks').click(),
    () => page.getByTestId('backlinks').waitFor(),
  );
  await step(
    'expand a folder',
    () => tree.getByRole('treeitem').first().click(),
    () => page.waitForTimeout(0),
  );

  await step(
    'make a note',
    () => page.keyboard.press(NEW_NOTE),
    () =>
      page.waitForFunction(
        () => document.activeElement?.getAttribute('data-testid') === 'note-title',
      ),
  );
  await page.keyboard.type('Typed at scale');
  await page.keyboard.press('Enter');
  // Typing: each key from its event to the end of the work before the next frame.
  await page.evaluate(() => {
    const keys: number[] = [];
    (window as unknown as { keyCosts: number[] }).keyCosts = keys;
    window.addEventListener(
      'keydown',
      (event) => {
        const start = event.timeStamp;
        requestAnimationFrame(() => {
          const channel = new MessageChannel();
          channel.port1.onmessage = () => keys.push(performance.now() - start);
          channel.port2.postMessage(null);
        });
      },
      true,
    );
  });
  await clearTasks(page);
  await cdp?.send('Profiler.start');
  for (const char of 'then we walked along the river past the old mill and the orchard. '.repeat(3))
    await page.keyboard.type(char, { delay: 60 });
  await page.waitForTimeout(3000);
  await keepProfile('typing');
  const costs = await page.evaluate(() =>
    [...(window as unknown as { keyCosts: number[] }).keyCosts].sort((a, b) => a - b),
  );
  budget(name('a key to its frame, p95'), costs[Math.floor(costs.length * 0.95)] ?? 0, null);
  budget(name('a key to its frame, slowest'), costs.at(-1) ?? 0, null);
  budget(name('typing, longest freeze'), await longest(page), null);

  const overlay = page.getByTestId('search');
  const results = overlay.getByRole('listbox', { name: 'Search results' }).getByRole('option');
  await step(
    'open search',
    () => page.keyboard.press('ControlOrMeta+Shift+KeyF'),
    () => overlay.getByRole('combobox', { name: 'Search notes' }).waitFor(),
  );
  const field = overlay.getByRole('combobox', { name: 'Search notes' });
  await step(
    'first search, a rare word',
    () => field.fill('quizzical0'),
    () => results.first().waitFor(),
  );
  await step(
    'search, no match',
    () => field.fill('zzzznothing'),
    () => results.first().waitFor({ state: 'detached' }),
  );
  await step(
    'search, a common word',
    () => field.fill('ba'),
    () => results.first().waitFor(),
  );
  await step(
    'search, no match again',
    () => field.fill('zzzznothing'),
    () => results.first().waitFor({ state: 'detached' }),
  );
  // No note has the last letter as a word, so the words before it are searched again (A2017).
  await step(
    'search, a common word and a letter no note has',
    () => field.fill('ba ж'),
    () => results.first().waitFor(),
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  const quick = page.getByRole('dialog', { name: 'Quick Open' });
  await step(
    'open Quick Open',
    () => page.keyboard.press('ControlOrMeta+KeyP'),
    () => quick.waitFor(),
  );
  await step(
    'Quick Open, a title',
    () => quick.getByRole('combobox').fill('Typed at scale'),
    () => quick.getByRole('option').filter({ hasText: 'Typed at scale' }).first().waitFor(),
  );
  await page.keyboard.press('Escape');

  await page.keyboard.press('ControlOrMeta+KeyP');
  await quick.getByRole('combobox').fill('Scale base');
  await quick.getByRole('option').filter({ hasText: 'Scale base' }).first().waitFor();
  await step(
    'open a base over every note',
    () => page.keyboard.press('Enter'),
    () => page.getByTestId('base-count').waitFor(),
  );

  for (const [what, path] of [
    ['Tags', '/tags'],
    ['Tasks', '/tasks'],
    ['Properties', '/properties'],
    ['Trash', '/trash'],
  ] as const) {
    await step(
      `open ${what}`,
      () =>
        page.evaluate((to) => {
          window.history.pushState(null, '', to);
          window.dispatchEvent(new PopStateEvent('popstate'));
        }, path),
      () =>
        page.waitForFunction(
          (to) => location.pathname === to && !!document.querySelector('main h1, main h2'),
          path,
        ),
    );
  }
  await step(
    'open Graph',
    () => page.keyboard.press(GRAPH),
    () => page.getByTestId('graph-canvas').waitFor(),
  );
  await heap(page, 'at the end');
  // As the Mac app asks each window to when it quits, with everything pushed already.
  await synced();
  await step(
    'close, with nothing to send',
    () => page.evaluate(() => window.__penmossFake!.close!('close')),
    () => Promise.resolve(),
  );
  console.log(`[scale] steps that failed: ${failed.join('; ') || 'none'}`);
  await context.close();
  await mac.close();
});
