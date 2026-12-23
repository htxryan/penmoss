// Temporary, never merged: walks the Mac app on GitHub's Mac and photographs its windows.
import { test, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { GitHost } from '../../../web/test/e2e/support/git-host';
import { SEED } from '../../../web/test/e2e/_live_seed';
import { body, capturePage, firstRunPasteUrl, go, launch, mainBounds, turnOnPlugins } from './support';

const OUT = process.env['LIVE_OUT']!;
mkdirSync(OUT, { recursive: true });
const FULL = false;
const print = (...a: unknown[]) =>
  console.log('[mac]', ...a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))));

test('mac', async () => {
  test.setTimeout(0);
  const host = new GitHost();
  const seeded = await host.seed(SEED);
  const ids = Object.fromEntries((SEED.notes ?? []).map((n, i) => [n.title, seeded.noteIds[i]!]));
  const t0 = Date.now();
  const { app, page } = await launch({ macWindow: false });
  print('TIME launch to page', Date.now() - t0);
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`throw: ${e.stack ?? e.message}`));

  const windows = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => ({
        id: w.getMediaSourceId(),
        title: w.getTitle(),
        visible: w.isVisible(),
        focused: w.isFocused(),
        bounds: w.getBounds(),
        url: w.webContents.getURL(),
        full: w.isFullScreen(),
      })),
    );
  const shot = async (name: string, match: (w: Awaited<ReturnType<typeof windows>>[number]) => boolean = (w) => !/window|capture/.test(w.url)) => {
    await page.waitForTimeout(450);
    const w = (await windows()).filter((x) => x.visible).find(match);
    if (!w) return print('no window for', name, await windows());
    execFileSync('screencapture', ['-x', '-o', `-l${w.id.split(':')[1]}`, join(OUT, `${name}.png`)]);
  };
  const screen = async (name: string) => {
    await page.waitForTimeout(450);
    execFileSync('screencapture', ['-x', join(OUT, `screen-${name}.png`)]);
  };
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      print('STEP FAILED', name, String((e as Error).message).slice(0, 350));
      await shot(`fail-${name}`).catch(() => {});
      await page.keyboard.press('Escape').catch(() => {});
    }
    for (const e of errors.splice(0)) print('CONSOLE', name, e.slice(0, 500));
  };
  const focus = (p: Page = page) =>
    p.evaluate(() => {
      const e = document.activeElement;
      if (!e || e === document.body) return 'BODY';
      return `${e.tagName.toLowerCase()}[${e.getAttribute('data-testid') ?? e.getAttribute('data-command') ?? e.getAttribute('aria-label') ?? (e.textContent ?? '').slice(0, 20)}]`;
    });
  const open = async (title: string) => {
    await go(page, `/notes/${ids[title]}`);
    await page.waitForTimeout(500);
  };
  const clickMenu = (label: string[]) =>
    app.evaluate(({ Menu, BrowserWindow }, path) => {
      let items = Menu.getApplicationMenu()!.items;
      let item = null;
      for (const each of path) {
        item = items.find((i) => i.label === each) ?? null;
        if (!item) return `no ${each} in ${items.map((i) => i.label).join(', ')}`;
        items = item.submenu?.items ?? [];
      }
      item!.click(undefined, BrowserWindow.getFocusedWindow() ?? undefined, undefined as never);
      return 'ok';
    }, label);

  await step('capture-first', async () => {
    await app.evaluate(() =>
      (globalThis as never as { penmossDesktop: { showCapture: () => void } }).penmossDesktop.showCapture(),
    );
    const cap = await capturePage(app);
    await cap.waitForTimeout(900);
    await shot('00-capture-none', (w) => /capture/.test(w.url));
    await cap.keyboard.press('Escape');
    await page.waitForTimeout(500);
    print('capture shown after Escape', (await windows()).filter((w) => /capture/.test(w.url) && w.visible).length);
  });
  // First run.
  await step('firstrun', async () => {
    await mainBounds(app, { x: 40, y: 60, width: 1280, height: 800 });
    await shot('01-first-run');
    await screen('first-run');
    const first = page.getByTestId('first-run');
    await first.getByTestId('first-run-start').click();
    await shot('02-first-run-choose');
    print('focus in first run', await focus());
    await page.reload();
    await firstRunPasteUrl(page, seeded.remote);
    await page.locator('#app-sidebar').waitFor({ timeout: 60_000 });
    await shot('03-home');
  });
  // The menu bar, whole.
  await step('menus', async () => {
    const dump = await app.evaluate(({ Menu }) => {
      const walk = (items: Electron.MenuItem[], depth: number): string[] =>
        items.flatMap((i) => [
          `${'  '.repeat(depth)}${i.type === 'separator' ? '---' : `${i.label || `(${i.role})`}${i.accelerator ? `  [${String(i.accelerator)}]` : ''}${i.enabled ? '' : '  (off)'}${i.visible ? '' : '  (hidden)'}${i.checked ? '  ✓' : ''}`}`,
          ...(i.submenu ? walk(i.submenu.items, depth + 1) : []),
        ]);
      return walk(Menu.getApplicationMenu()!.items, 0);
    });
    print('MENU');
    console.log(dump.join('\n'));
  });
  for (const [i, title] of ['Garden Plan', 'Shelf Notes', 'Books', 'Garden Dashboard'].entries())
    await step(title, async () => {
      await open(title);
      await shot(`1${i}-${title.replace(' ', '')}`);
    });
  await step('screen', () => screen('main'));
  // The tooltip over a page's frame: rest on New Here (or any tip), then into the frame.
  await step('tooltip', async () => {
    await turnOnPlugins(page, ['app.penmoss.pages']);
    await open('Garden Dashboard');
    await page.waitForTimeout(1500);
    const tips = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-tip]')]
        .filter((e) => e.getClientRects().length && e.getBoundingClientRect().top < innerHeight)
        .map((e) => e.dataset['tip']),
    );
    print('tips', tips);
    const row = page.getByRole('treeitem', { name: 'Garden', exact: true }).last();
    await row.hover();
    const here = row.locator('[data-tip="New Here"]').first();
    await here.hover();
    await page.waitForTimeout(1300);
    print('tip shown', await page.getByTestId('tooltip').count());
    await shot('20-tooltip');
    const frame = page.locator('iframe').first();
    const b = (await frame.boundingBox())!;
    await page.mouse.move(b.x + 200, b.y + 200, { steps: 3 });
    await page.waitForTimeout(700);
    print('tip after moving into the frame', await page.getByTestId('tooltip').count());
    // As a fast pointer does: straight there in one move, before the tip has shown.
    await here.hover();
    await page.waitForTimeout(300);
    await page.mouse.move(b.x + 200, b.y + 200);
    await page.waitForTimeout(1500);
    print('tip after a fast move in', await page.getByTestId('tooltip').count());
    // And straight out of the window while waiting.
    for (const target of [[400, 8]] as const) {
      await here.hover();
      await page.waitForTimeout(1300);
      await page.mouse.move(...target);
      await page.waitForTimeout(600);
      print('tip after moving to the title bar', target, await page.getByTestId('tooltip').count());
    }
  });
  await step('calendar', async () => {
    await page.locator('.calendar-nav').first().scrollIntoViewIfNeeded();
    print('month', await page.locator('.calendar-month').first().evaluate((e) => [e.textContent, e.scrollWidth, e.clientWidth, e.closest('.sidebar')?.clientWidth]));
    await shot('23-calendar');
  });
  await step('drag', async () => {
    const tree = page.getByRole('tree', { name: 'Folders and notes' });
    const from = tree.getByRole('treeitem', { name: 'Middlemarch', exact: true });
    const to = tree.getByRole('treeitem', { name: 'Work', exact: true });
    await to.scrollIntoViewIfNeeded();
    await from.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    const [a, b] = [(await from.boundingBox())!, (await to.boundingBox())!];
    print('boxes', a, b);
    await page.mouse.move(a.x + 60, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 66, a.y + a.height / 2 + 6, { steps: 3 });
    await page.mouse.move(b.x + 60, b.y + b.height / 2, { steps: 12 });
    await page.waitForTimeout(300);
    await page.mouse.up();
    await shot('24-moved');
    await page.getByTestId('moved-undo').click();
    await page.waitForTimeout(500);
    print('level after Undo', await from.getAttribute('aria-level'));
  });
  await step('sidebar', async () => {
    await open('Garden Plan');
    await page.keyboard.press('Meta+Backslash');
    await shot('21-rail');
    await page.keyboard.press('Meta+Backslash');
  });
  if (FULL) await step('settings', async () => {
    await page.keyboard.press('Meta+Comma');
    await shot('22-settings');
    const links = await page
      .getByRole('navigation', { name: 'Settings Sections' })
      .getByRole('link')
      .evaluateAll((l) => l.map((a) => a.getAttribute('href')!));
    for (const href of links) {
      await go(page, href);
      await shot(`3-${href.replace(/^\/settings\/?/, '').replace(/[/0-9A-Z]{26}/g, 'ID').replace(/\//g, '-') || 'index'}`);
    }
    await page.keyboard.press('Escape');
    print('after settings Escape', page.url(), await focus());
  });
  if (FULL) await step('dark', async () => {
    await go(page, '/settings/appearance');
    await page.getByTestId('theme-mode').getByText('Dark', { exact: true }).click();
    for (const t of ['Garden Plan', 'Books']) {
      await open(t);
      await shot(`40-dark-${t.replace(' ', '')}`);
    }
  });
  if (FULL) await step('narrow', async () => {
    for (const [w, h] of [
      [640, 560],
      [900, 640],
    ] as const) {
      await mainBounds(app, { x: 40, y: 60, width: w, height: h }).catch((e) => print(String(e).slice(0, 160)));
      await open('Garden Plan');
      await shot(`41-w${w}`);
    }
    await mainBounds(app, { x: 40, y: 60, width: 1280, height: 800 });
  });
  if (FULL) await step('light', async () => {
    await go(page, '/settings/appearance');
    await page.getByTestId('theme-mode').getByText('Light', { exact: true }).click();
  });
  // A note in its own window; keep on top.
  await step('notewindow', async () => {
    await open('Garden Plan');
    const [win] = await Promise.all([
      app.waitForEvent('window'),
      page.keyboard.press('Meta+Alt+KeyO'),
    ]);
    await win.waitForLoadState();
    await win.getByTestId('note-title').waitFor();
    await shot('50-note-window', (w) => /window\/notes/.test(w.url));
    print('focus in note window', await focus(win));
    print('windows', await windows());
    await screen('note-window');
    // Focus back to main, and both show the edit.
    await body(win).click();
    await win.keyboard.type('Typed in the note window. ');
    await page.waitForTimeout(900);
    print('main has the edit', (await body(page).innerText()).includes('Typed in the note window'));
    await win.keyboard.press('Meta+KeyW');
    await page.waitForTimeout(600);
    print('after close', (await windows()).length, 'focus', await focus());
  });
  await step('capture', async () => {
    print('menu', await clickMenu(['File', 'Quick Capture…']), await clickMenu(['File', 'Quick Capture']));
    await page.waitForTimeout(800);
    await shot('51-capture-in-app');
    await page.keyboard.press('Escape');
    const shown = await app.evaluate(() => {
      const d = (globalThis as never as { penmossDesktop: Record<string, unknown> }).penmossDesktop;
      return Object.keys(d);
    });
    print('hooks', shown);
    await app.evaluate(() => {
      const d = (globalThis as never as { penmossDesktop: { showCapture?: () => void; capture?: () => void } }).penmossDesktop;
      (d.showCapture ?? d.capture)?.();
    });
    const cap = await capturePage(app);
    await cap.waitForTimeout(700);
    await shot('52-capture-window', (w) => /capture/.test(w.url));
    print('focus in capture', await focus(cap));
    await screen('capture');
    await cap.keyboard.type('Buy twine');
    await shot('53-capture-typed', (w) => /capture/.test(w.url));
    await cap.keyboard.press('Escape');
    await page.waitForTimeout(500);
    print('windows after capture', await windows());
  });
  if (FULL) await step('timing', async () => {
    for (const n of ['Garden Plan', 'Books', 'Dune']) await open(n);
    const tree = page.getByRole('tree', { name: 'Folders and notes' });
    for (const n of ['Garden Plan', 'Long Read', 'Shelf Notes', 'Diagram', 'Dune']) {
      const t = await page.evaluate(() => performance.now());
      await tree.getByRole('treeitem', { name: n, exact: true }).click();
      await page.waitForFunction(
        (name) =>
          [...document.querySelectorAll<HTMLTextAreaElement>('[data-testid=note-title]')].some(
            (e) => e.getClientRects().length && e.value === name,
          ),
        n,
        { polling: 'raf' },
      );
      print('TIME open', n, Math.round((await page.evaluate(() => performance.now())) - t));
    }
    await open('Long Read');
    await body(page).click();
    await page.evaluate(() => {
      const w = window as never as { __ev: number[] };
      w.__ev = [];
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) if (e.name === 'keydown') w.__ev.push(Math.round(e.duration));
      }).observe({ type: 'event', durationThreshold: 16 } as never);
    });
    await page.keyboard.type('The quick brown fox jumps over the lazy dog', { delay: 40 });
    await page.waitForTimeout(500);
    print('KEYDOWN', await page.evaluate(() => (window as never as { __ev: number[] }).__ev));
  });
  if (FULL) await step('tabs', async () => {
    for (const n of ['Dune', 'Outline', 'Diagram', 'Meeting', 'Errands', 'Stock Table', 'Seed Order'])
      await page
        .getByRole('tree', { name: 'Folders and notes' })
        .getByRole('treeitem', { name: n, exact: true })
        .click({ modifiers: ['Meta'] })
        .catch((e) => print('tab', n, String(e).slice(0, 90)));
    await shot('60-many-tabs');
    await page.keyboard.press('Meta+Digit2');
    await page.waitForTimeout(300);
    print('tab 2', await page.evaluate(() => document.title), await focus());
    await clickMenu(['Tabs', 'Split Right']).then((r) => print('split', r));
    await shot('61-split');
  });
  if (FULL) await step('fullscreen', async () => {
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((w) => w.isVisible())!
        .setFullScreen(true);
    });
    await page.waitForTimeout(2500);
    await screen('fullscreen');
    print('full', (await windows())[0]);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((w) => w.isFullScreen())
        ?.setFullScreen(false);
    });
    await page.waitForTimeout(2500);
    await shot('62-after-fullscreen');
  });
  if (FULL) await step('closereopen', async () => {
    await open('Garden Plan');
    await body(page).getByText('Every other day.').click();
    const before = await focus();
    await clickMenu(['File', 'Close Window']).then((r) => print('close', r));
    await page.waitForTimeout(700);
    print('after close', (await windows()).map((w) => [w.url, w.visible]));
    await app.evaluate(({ app: a }) => void a.emit('activate', {}, false));
    await new Promise((r) => setTimeout(r, 1500));
    const again = app.windows().filter((w) => !w.isClosed());
    print('after activate', (await windows()).map((w) => [w.url, w.visible]), before, await focus(again.at(-1)));
  });
  await app.close().catch(() => {});
  await host.close();
});
void (0 as unknown as ElectronApplication);
