// Temporary, never merged: walks due dates in the Mac app on GitHub's Mac.
import { test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { GitHost } from '../../../web/test/e2e/support/git-host';
import { SEED } from '../../../web/test/e2e/_tasks_seed';
import { firstRunPasteUrl, go, launch, mainBounds, turnOnPlugins } from './support';

const OUT = process.env['LIVE_OUT']!;
mkdirSync(OUT, { recursive: true });
const print = (...a: unknown[]) => console.log('[mac]', ...a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))));

test('mac', async () => {
  test.setTimeout(0);
  const host = new GitHost();
  const seeded = await host.seed(SEED as never);
  const ids = Object.fromEntries(SEED.notes.map((n, i) => [n.title, seeded.noteIds[i]!]));
  const { app, page } = await launch({ macWindow: false });
  page.setDefaultTimeout(9000);
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) print('CONSOLE', m.text().slice(0, 300)); });
  page.on('pageerror', (e) => print('THROW', e.message));
  let n = 0;
  const shot = async (what: string) => {
    await page.waitForTimeout(450);
    const id = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.isVisible() && !/window|capture/.test(w.webContents.getURL()))?.getMediaSourceId());
    if (id) execFileSync('screencapture', ['-x', '-o', `-l${id.split(':')[1]}`, join(OUT, `mac-${String(++n).padStart(2, '0')}-${what}.png`)]);
  };
  const step = async (what: string, fn: () => Promise<unknown>) => {
    try { const r = await fn(); print('ok', what, r ?? ''); } catch (e) { print('FAILED', what, String((e as Error).message).slice(0, 500)); await shot(`fail-${what}`).catch(() => {}); await page.keyboard.press('Escape'); }
  };
  const row = (words: string) => page.getByTestId('task-row').filter({ hasText: words });
  const picker = page.getByTestId('due-picker');
  const focus = () => page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName} ${e.getAttribute('aria-label') ?? (e.textContent ?? '').slice(0, 30)}` : 'none'; });
  await step('first run', async () => { await mainBounds(app, { x: 40, y: 60, width: 1280, height: 800 }); await firstRunPasteUrl(page, seeded.remote); await page.locator('#app-sidebar').waitFor({ timeout: 60_000 }); });
  await step('tasks', async () => { await page.getByTestId('open-tasks').click(); await page.getByTestId('task-row').first().waitFor({ timeout: 30_000 }); await shot('by-note'); });
  await step('by due', async () => { await page.getByTestId('tasks-sort').selectOption('due'); await shot('by-due'); return page.getByTestId('tasks-groups').innerText(); });
  await step('set', async () => { await row('Mend the gate').hover(); await row('Mend the gate').getByTestId('task-due').click(); await picker.waitFor(); await shot('menu'); await picker.getByRole('button', { name: /^Next Week/ }).click(); await page.waitForTimeout(700); await shot('set'); return [await page.getByTestId('tasks-due-toast').innerText(), await focus()]; });
  await step('open the task', async () => { await row('Order seeds').getByTestId('task-link').click(); await page.locator('.pm-due').first().waitFor({ timeout: 20_000 }); await shot('note'); });
  await step('shortcut', async () => { await page.getByText('Mend the gate').last().click({ position: { x: 30, y: 10 } }); await page.keyboard.press('Meta+Shift+D'); await picker.waitFor(); await shot('shortcut'); await page.keyboard.press('Escape'); return [await picker.count(), await focus()]; });
  await step('two tasks at once', async () => { await page.keyboard.press('Meta+A'); await page.keyboard.press('Meta+Shift+D'); await picker.waitFor(); await picker.getByRole('button', { name: /^Tomorrow/ }).click(); await page.waitForTimeout(400); await shot('all-tomorrow'); return page.locator('.pm-due').allTextContents(); });
  await step('undo', async () => { await page.keyboard.press('Meta+Z'); await page.waitForTimeout(300); return page.locator('.pm-due').allTextContents(); });
  await step('palette', async () => { await page.getByText('Mend the gate').last().click({ position: { x: 30, y: 10 } }); await page.keyboard.press('Meta+K'); await page.keyboard.type('due date'); await shot('palette'); await page.keyboard.press('Enter'); await page.waitForTimeout(500); const open = await picker.count(); await shot('palette-menu'); await page.keyboard.press('Escape'); return open; });
  await step('@due', async () => { await turnOnPlugins(page, ['app.penmoss.dates']); await go(page, `/notes/${ids['Errands']}`); await page.getByText('Return the library books').last().click(); await page.keyboard.press('End'); await page.keyboard.type(' @due tom'); await page.waitForTimeout(900); await shot('at-due'); await page.keyboard.press('Enter'); await page.waitForTimeout(400); return page.locator('.pm-due').allTextContents(); });
  await step('kept in git', async () => { await page.waitForTimeout(1000); return page.evaluate(() => document.querySelector('.ProseMirror')?.textContent); });
  await app.close();
});
