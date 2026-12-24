import { execFileSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
/** `$PENMOSS_SCALE_PROFILES`: the main process's CPU profile of the first open goes there. */
const PROFILES = process.env['PENMOSS_SCALE_PROFILES'];

test.skip(!REPO, 'only with a generated notebook');
const running = new Set<Launched>();
test.afterEach(async () => {
  for (const { app } of running) await app.close().catch(() => undefined);
  running.clear();
});
test.afterAll(() => removeDataDirs());

const report = (what: string, value: number, unit?: string) =>
  budget(`scale ${NOTES}: Mac app, ${what}`, value, null, unit ? { unit } : {});

const tree = ({ page }: Launched) => page.getByRole('tree', { name: 'Folders and notes' });
const rows = (launched: Launched) => tree(launched).getByRole('treeitem').first();
const synced = ({ page }: Launched) =>
  page.locator('[data-testid="section-sync"][data-state="synced"][data-pending="0"]');

/** When the agents' copy of the notebook (`~/.penmoss/git/<id>`) last synced; null before it has. */
const agentsSynced = ({ home }: Launched) => {
  const [at] = globSync(join(home, 'git', '*', 'synced-at'));
  return at ? statSync(at).mtimeMs : null;
};

/**
 * What Activity Monitor calls each process's memory: what macOS would have to find room for. The
 * resident size above also counts pages the process has already given back, until something else
 * wants them.
 */
function footprints(processes: ReadonlyArray<{ name: string; pid: number }>, when: string): void {
  let total = 0;
  for (const { name, pid } of processes) {
    const text = execFileSync('footprint', [String(pid)], { encoding: 'utf8' });
    const [, size = '0', unit = 'MB'] = /phys_footprint: ([\d.]+) (KB|MB|GB)/.exec(text) ?? [];
    const mb = Number(size) * (unit === 'KB' ? 0.001 : unit === 'GB' ? 1000 : 1);
    total += mb;
    console.log(`[scale] ${when}: ${name} footprint ${mb.toFixed(0)} MB`);
    // The largest kinds of it (tag 16 is V8's heap, 14 Chromium's own allocator).
    const kinds = text.split('\n').filter((line) => /^\s*\d+ MB/.test(line));
    if (mb > 300) console.log(kinds.slice(0, 5).join('\n'));
  }
  report(`footprint of every process ${when}`, total, 'MB');
}

/** Each process's memory, and the longest the main process (menus, windows) could not answer. */
async function processes({ app }: Launched, when: string): Promise<void> {
  const { memory, gap } = await app.evaluate(({ app: electron }) => ({
    memory: electron.getAppMetrics().map((each) => ({
      name: each.name ?? each.serviceName ?? each.type,
      pid: each.pid,
      mb: each.memory.workingSetSize / 1000,
    })),
    gap: (globalThis as unknown as { longestGap?: number }).longestGap ?? 0,
  }));
  for (const { name, mb } of memory) console.log(`[scale] ${when}: ${name} ${mb.toFixed(0)} MB`);
  if (process.platform === 'darwin') footprints(memory, when);
  const main = await app.evaluate(() => process.memoryUsage());
  console.log(`[tmp] ${when}: main ${JSON.stringify(main)}`);
  for (const page of app.context().pages()) {
    const heap = await page.evaluate(() => ({
      path: location.pathname,
      gc: typeof (globalThis as { gc?: unknown }).gc,
      heap: (performance as unknown as { memory: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory.totalJSHeapSize,
    }));
    console.log(`[tmp] ${when}: page ${JSON.stringify(heap)}`);
  }
  report(
    `memory of every process ${when}`,
    memory.reduce((sum, { mb }) => sum + mb, 0),
    'MB',
  );
  report(`main process's longest pause, ${when}`, gap);
}

/** TEMPORARY: what each way of collecting gives back. */
async function experiment({ app, page }: Launched, when: string): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const pids = await app.evaluate(({ app: electron, BrowserWindow }) => ({
    main: process.pid,
    gpu: electron.getAppMetrics().find((each) => each.type === 'GPU')?.pid ?? 0,
    page: BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('/capture'))!
      .webContents.getOSProcessId(),
  }));
  const look = async (what: string) => {
    await page.waitForTimeout(4000);
    const heap = (await cdp.send('Runtime.getHeapUsage')) as unknown as Record<string, number>;
    const size = (pid: number) => {
      const text = execFileSync('footprint', [String(pid)], { encoding: 'utf8' });
      const kinds = text.split('\n').filter((l) => /app-specific tag|MALLOC|IOSurf|untagged/.test(l) && /^\s*\d+ MB/.test(l));
      return `${/phys_footprint: (.*)/.exec(text)?.[1]} [${kinds.map((l) => l.trim().replace(/\s+/g, ' ')).join(' | ')}]`;
    };
    console.log(`[exp] ${when}, ${what}: page ${size(pids.page)} heap ${JSON.stringify(heap)}`);
    console.log(`[exp] ${when}, ${what}: main ${size(pids.main)}`);
  };
  await look('nothing');
  type Gc = (options?: object) => Promise<void>;
  await page.evaluate(() => (globalThis as unknown as { gc: Gc }).gc({ type: 'major', execution: 'async' }));
  await look('page gc async');
  await page.evaluate(() => void (globalThis as unknown as { gc: Gc }).gc({ type: 'major', flavor: 'last-resort' }));
  await look('page gc last resort');
  await cdp.send('HeapProfiler.collectGarbage');
  await look('page cdp collect');
  await cdp.send('Memory.simulatePressureNotification', { level: 'critical' });
  await look('page pressure');
  const main = (options: object) =>
    app.evaluate(async (_electron, given) => {
      process.getBuiltinModule('node:v8').setFlagsFromString('--expose-gc');
      const gc = process.getBuiltinModule('node:vm').runInNewContext('gc') as Gc;
      await gc(given);
    }, options);
  await main({ type: 'major', execution: 'async' });
  await look('main gc');
  await main({ type: 'major', flavor: 'last-resort' });
  await look('main gc last resort');
  const heaps = await app.evaluate(() => {
    const v8 = process.getBuiltinModule('node:v8');
    return JSON.stringify({ s: v8.getHeapStatistics(), m: process.memoryUsage() });
  });
  console.log(`[exp] ${when}: main heaps ${heaps}`);
  console.log(execFileSync('footprint', [String(pids.main)], { encoding: 'utf8' }));
  await cdp.detach();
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

/** Profiles the main process until `stop`, which writes it. */
async function profileMain({ app }: Launched): Promise<{ stop(name: string): Promise<void> }> {
  await app.evaluate(async () => {
    const { Session } = process.getBuiltinModule('node:inspector/promises');
    const session = new Session();
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Profiler.setSamplingInterval', { interval: 2000 });
    await session.post('Profiler.start');
    (globalThis as unknown as { profiling: typeof session }).profiling = session;
  });
  return {
    stop: async (name) => {
      const profile = await app.evaluate(async () => {
        const session = (
          globalThis as unknown as {
            profiling: InstanceType<typeof import('node:inspector/promises').Session>;
          }
        ).profiling;
        return JSON.stringify((await session.post('Profiler.stop')).profile);
      });
      mkdirSync(PROFILES!, { recursive: true });
      writeFileSync(join(PROFILES!, `main-${name}.cpuprofile`), profile);
    },
  };
}

async function start(userData?: string): Promise<Launched> {
  const launched = await launch(userData ? { userData } : {});
  running.add(launched);
  await watchMain(launched);
  // Small enough for the screen of GitHub's Macs (1024 × 677).
  await mainBounds(launched.app, { x: 0, y: 0, width: 1000, height: 650 });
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
  const profile = PROFILES ? await profileMain(first) : null;
  await timed('first open, until the tree shows', async () => {
    await firstRunPasteUrl(first.page, `file://${REPO}`);
    // Setting Up offers it once the first sync has gone on for a while.
    const openNow = first.page.getByTestId('first-run-open-now');
    const section = notebookSection(first.page, 'Scale');
    await expect(openNow.or(section).first()).toBeVisible({ timeout: FIRST_OPEN });
    if (await openNow.isVisible()) await openNow.click();
    await expect(section).toBeVisible({ timeout: FIRST_OPEN });
    await expect(rows(first)).toBeVisible({ timeout: FIRST_OPEN });
  });
  await shot(first, 'first-notes');
  await timed('first open, from then until all is synced', () =>
    expect(synced(first)).toBeAttached({ timeout: FIRST_OPEN }),
  );
  await shot(first, 'first-synced');
  await processes(first, 'after the first sync');
  await first.page.waitForTimeout(60_000);
  await processes(first, 'a minute after the first sync');
  await experiment(first, 'first sync');
  await profile?.stop('first-open');
  await timed('quit right after the first sync', () => first.app.close());
  running.delete(first);

  let again!: Launched;
  const relaunched = Date.now();
  await timed('launched again, until the tree shows', async () => {
    again = await start(first.userData);
    await expect(rows(again)).toBeVisible({ timeout: STEP });
  });
  const later = PROFILES ? await profileMain(again) : null;
  errors.push(...again.errors);
  await timed('launched again, from then until synced', () =>
    expect(synced(again)).toBeAttached({ timeout: STEP }),
  );
  await processes(again, 'launched again');
  await again.page.waitForTimeout(60_000);
  await processes(again, 'a minute after launching again');
  await experiment(again, 'again');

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
    ['Tasks', '/tasks', '[data-testid="task-row"]'],
    ['Tags', '/tags', '.tags-page-top'],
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
    await expect(
      search.getByRole('listbox', { name: 'Search results' }).getByRole('option').first(),
    ).toBeVisible({ timeout: STEP });
  });
  await shot(again, 'search');
  // Made in the background from the first sync on, and finished after the launch above.
  await expect.poll(() => agentsSynced(again), { timeout: FIRST_OPEN }).not.toBeNull();
  report(
    'the agents’ copy synced, from launching again',
    Math.max(0, agentsSynced(again)! - relaunched),
  );
  await processes(again, 'at the end');
  await later?.stop('later');
  await expect(synced(again)).toBeAttached({ timeout: STEP });
  await page.waitForTimeout(60_000);
  await processes(again, 'a minute after the end');
  await timed('quit after a rest', () => again.app.close());
  running.delete(again);
  expect(errors).toEqual([]);
});
