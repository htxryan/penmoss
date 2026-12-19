// Temporary recording harness for the manual testing guide (not committed): the Mac app on the
// seed notebook, its window recorded frame by frame, with a caption for every step.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { dataDir, firstRunPasteUrl, go, launch, type Launched, mainBounds } from './support';

const BUNDLE = fileURLToPath(new URL('./_rec_seed.bundle', import.meta.url));

export async function caption(page: Page, text: string, tone: 'step' | 'ok' | 'fail' = 'step') {
  await page
    .evaluate(
      ({ text, tone }) => {
        let el = document.getElementById('__rec_cap');
        if (!el) {
          el = document.createElement('div');
          el.id = '__rec_cap';
          el.style.cssText =
            'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483647;max-width:min(92vw,1100px);padding:12px 20px;border-radius:10px;font:600 20px/1.35 -apple-system,system-ui,sans-serif;color:#fff;pointer-events:none;box-shadow:0 6px 24px rgba(0,0,0,.35);text-align:center';
          document.documentElement.appendChild(el);
        }
        el.style.background = tone === 'fail' ? '#b3261e' : tone === 'ok' ? '#1f6f43' : 'rgba(20,24,21,.92)';
        el.textContent = text;
      },
      { text, tone },
    )
    .catch(() => undefined);
}

export interface Session {
  launched: Launched;
  page: Page;
  step: (id: string, text: string, fn: () => Promise<void>, hold?: number) => Promise<void>;
  stop: () => Promise<void>;
}

/** Launch on the seed notebook, start recording, and give a step function. */
export async function start(item: string, title: string, testInfo: TestInfo): Promise<Session> {
  const remote = join(dataDir(), 'seed.git');
  execFileSync('git', ['clone', '--bare', '--quiet', BUNDLE, remote]);
  const launched = await launch();
  const { app, page } = launched;
  await mainBounds(app, { x: 0, y: 0, width: 1440, height: 900 });
  await firstRunPasteUrl(page, `file://${remote}`);
  await expect(page.locator('#app-sidebar')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Shelf Notes').first()).toBeVisible({ timeout: 60_000 });
  // The usage question may come over the app once.
  const share = page.getByRole('button', { name: 'Don’t Share' });
  if (await share.isVisible().catch(() => false)) await share.click();

  const framesDir = join(testInfo.outputDir, 'frames');
  mkdirSync(framesDir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const stamps: { file: string; ts: number }[] = [];
  let index = 0;
  cdp.on('Page.screencastFrame', (ev) => {
    const file = `${String(index++).padStart(5, '0')}.jpg`;
    writeFileSync(join(framesDir, file), Buffer.from(ev.data, 'base64'));
    stamps.push({ file, ts: ev.metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => undefined);
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: 1440, maxHeight: 900 });
  const results = join(testInfo.outputDir, 'results.jsonl');
  await caption(page, `${title} · Mac`);
  await page.waitForTimeout(2000);

  const step = async (id: string, text: string, fn: () => Promise<void>, hold = 1400) => {
    await caption(page, `${id.toUpperCase()} · ${text}`);
    await page.waitForTimeout(900);
    try {
      await fn();
      await page.waitForTimeout(hold);
      await caption(page, `✓ ${id.toUpperCase()} · ${text}`, 'ok');
      appendFileSync(results, JSON.stringify({ item, id, platform: 'M', ok: true }) + '\n');
    } catch (error) {
      const msg = String((error as Error).message ?? error)
        .replace(/\u001b\[[0-9;]*m/g, '')
        .split('\n')[0]!
        .slice(0, 160);
      await caption(page, `✗ ${id.toUpperCase()} · ${msg}`, 'fail');
      appendFileSync(results, JSON.stringify({ item, id, platform: 'M', ok: false, note: msg }) + '\n');
      await page.screenshot({ path: join(testInfo.outputDir, `fail-${id}.png`) }).catch(() => undefined);
    }
    await page.waitForTimeout(900);
  };
  const stop = async () => {
    await caption(page, `End of ${title} · Mac`);
    await page.waitForTimeout(1500);
    await cdp.send('Page.stopScreencast').catch(() => undefined);
    writeFileSync(join(framesDir, 'stamps.json'), JSON.stringify(stamps));
    await app.close().catch(() => undefined);
  };
  return { launched, page, step, stop };
}

/** Clicks a menu item of the Mac's menu bar by its label path, as choosing it does. */
export async function menu(launched: Launched, ...path: string[]): Promise<void> {
  await launched.app.evaluate(({ Menu, BrowserWindow }, labels) => {
    let items = Menu.getApplicationMenu()!.items;
    let item: Electron.MenuItem | undefined;
    for (const label of labels) {
      item = items.find((each) => each.label === label);
      if (!item) throw new Error(`No menu item ${labels.join(' → ')}`);
      items = item.submenu?.items ?? [];
    }
    item!.click(undefined, BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0], undefined as never);
  }, path);
}

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { DESKTOP } from './support';

const ELECTRON = createRequire(import.meta.url)('electron') as unknown as string;

/** Runs the app as the CLI against this launch's ~/.penmoss and shows the output on screen. */
export async function terminal(s: Session, args: readonly string[], until?: RegExp, mayFail = false): Promise<string> {
  const run = () =>
    spawnSync(ELECTRON, [DESKTOP, '--penmoss-cli', ...args], {
      env: { ...process.env, PENMOSS_HOME: s.launched.home },
      encoding: 'utf8',
      timeout: 60_000,
    });
  let out = run();
  const end = Date.now() + 60_000;
  while (until && !until.test(out.stdout) && Date.now() < end) {
    await s.page.waitForTimeout(2000);
    out = run();
  }
  const text = `$ penmoss ${args.join(' ')}\n${out.stdout}${out.stderr}`;
  await s.page.evaluate((t) => {
    let el = document.getElementById('__rec_term');
    if (!el) {
      el = document.createElement('pre');
      el.id = '__rec_term';
      el.style.cssText =
        'position:fixed;right:24px;top:70px;z-index:2147483646;width:640px;max-height:520px;overflow:hidden;margin:0;padding:16px;border-radius:10px;background:#0d1110;color:#cfe8cf;font:13px/1.45 ui-monospace,Menlo,monospace;white-space:pre-wrap;box-shadow:0 8px 30px rgba(0,0,0,.4)';
      document.documentElement.appendChild(el);
    }
    el.textContent = t;
  }, text.slice(0, 2500));
  if (mayFail) return `${out.stdout}${out.stderr}`;
  if (out.status !== 0) throw new Error(`penmoss ${args.join(' ')} exited ${out.status}`);
  if (until && !until.test(out.stdout)) throw new Error(`penmoss ${args.join(' ')} never showed ${until}`);
  return out.stdout;
}

export async function closeTerminal(page: Page): Promise<void> {
  await page.evaluate(() => document.getElementById('__rec_term')?.remove()).catch(() => undefined);
}

/** Opens a note from the sidebar's folders, as a person would: openNote(page, 'Reading', 'Books'). */
export async function openNote(page: Page, ...path: string[]): Promise<void> {
  const tree = page.getByRole('tree', { name: 'Folders and notes' });
  if (!(await tree.isVisible().catch(() => false))) {
    await go(page, '/');
    await expect(tree).toBeVisible({ timeout: 15_000 });
  }
  for (const [i, name] of path.entries()) {
    const item = tree.getByRole('treeitem', { name, exact: true, level: i + 1 }).first();
    await item.scrollIntoViewIfNeeded();
    if (i < path.length - 1) {
      if ((await item.getAttribute('aria-expanded')) !== 'true') {
        await item.focus();
        await page.keyboard.press('ArrowRight');
      }
    } else {
      await item.click();
    }
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(600);
}
