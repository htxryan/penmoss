// Temporary, never merged: walks due dates in the built web app and photographs each step.
import { seeded, test } from './fixtures';
import { SEED } from './_tasks_seed';
import { setPlugin, visit } from './support/app';

const OUT = process.env['LIVE_OUT']!;
test.use({ seed: SEED as never, analytics: { consent: 'yes' } } as never);
for (const [name, width, height, touch, dark] of [
  ['desk', 1280, 800, false, false],
  ['dark', 1280, 800, false, true],
  ['phone', 390, 844, true, false],
] as const) {
  test.describe(name, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: 2 });
    test(name, async ({ page, notebook }) => {
      test.setTimeout(600_000);
      page.setDefaultTimeout(9000);
      const nb = seeded(notebook);
      const ids = Object.fromEntries(SEED.notes.map((n, i) => [n.title, nb.noteIds[i]]));
      const print = (...a: unknown[]) => console.log(`[${name}]`, ...a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))));
      page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) print('CONSOLE', m.text().slice(0, 300)); });
      page.on('pageerror', (e) => print('THROW', e.message));
      let n = 0;
      const shot = async (what: string) => { await page.waitForTimeout(350); await page.screenshot({ path: `${OUT}/${name}-${String(++n).padStart(2, '0')}-${what}.png` }); };
      const step = async (what: string, fn: () => Promise<unknown>) => {
        try { const r = await fn(); print('ok', what, r ?? ''); } catch (e) { print('FAILED', what, String((e as Error).message).slice(0, 500)); await shot(`fail-${what}`); await page.keyboard.press('Escape'); }
      };
      const focus = () => page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName} ${e.getAttribute('data-testid') ?? ''} ${e.getAttribute('aria-label') ?? (e.textContent ?? '').slice(0, 30)}` : 'none'; });
      const press = (l: ReturnType<typeof page.locator>) => (touch ? l.tap() : l.click());
      const row = (words: string) => page.getByTestId('task-row').filter({ hasText: words });
      const list = () => page.getByTestId('tasks-groups').innerText();
      const picker = page.getByTestId('due-picker');
      const small = () => page.evaluate(() => [...document.querySelectorAll('.tasks-page button, .tasks-page select, .tasks-page input, [data-testid=due-picker] button')].filter((e) => e.getClientRects().length).map((e) => { const b = e.getBoundingClientRect(); return [e.className || e.tagName, Math.round(b.width), Math.round(b.height)] as const; }).filter(([, w, h]) => w < 40 || h < 40).map(String).filter((x, i, a) => a.indexOf(x) === i));
      await visit(page, '/tasks');
      await page.getByTestId('task-row').first().waitFor({ timeout: 60_000 });
      await step('by note', async () => { await shot('by-note'); return list(); });
      await step('by due', async () => { await page.getByTestId('tasks-sort').selectOption('due'); await shot('by-due'); return list(); });
      await step('sideways', () => page.evaluate(() => [document.documentElement.scrollWidth, innerWidth, document.querySelector('[data-testid=tasks-scroll]')!.scrollWidth, document.querySelector('[data-testid=tasks-scroll]')!.clientWidth]));
      if (touch) await step('small targets', small);
      await step('hover', async () => { if (!touch) { await row('Mend the gate').hover(); await shot('hover'); } });
      await step('open menu', async () => { await press(row('Mend the gate').getByTestId('task-due')); await picker.waitFor(); await shot('menu'); return [await focus(), await picker.boundingBox(), touch ? await small() : '']; });
      await step('pick 14th', async () => { await press(picker.getByRole('button', { name: 'Next Month' })); await shot('menu-next-month'); await press(picker.locator('.pm-due-day:not([data-outside])').nth(13)); await page.waitForTimeout(700); await shot('picked'); return [await page.getByTestId('tasks-due-toast').innerText(), await focus()]; });
      await step('undo', async () => { await press(page.getByTestId('tasks-undo')); await page.waitForTimeout(700); return [await focus(), await list()]; });
      await step('menu of a dated task at the end', async () => { await row('Lift the potatoes').scrollIntoViewIfNeeded(); await press(row('Lift the potatoes').getByTestId('task-due')); await shot('menu-dated'); await press(picker.getByRole('button', { name: 'Remove Date' })); await page.waitForTimeout(600); await shot('removed'); return page.getByTestId('tasks-due-toast').innerText(); });
      await step('keyboard', async () => { await row('Ship relay links').getByTestId('task-due').focus(); await page.keyboard.press('Enter'); await page.keyboard.press('ArrowDown'); const at = await focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(600); return [at, await focus(), await page.getByTestId('tasks-due-toast').innerText()]; });
      await step('press outside', async () => { await press(row('Buy coffee').getByTestId('task-due')); await picker.waitFor(); await page.mouse.click(width / 2, 12); return picker.count(); });
      await step('tick with link', async () => { await press(row('Renew the').getByTestId('task-checkbox')); await page.waitForTimeout(600); await shot('ticked'); return page.getByTestId('tasks-ticked-toast').innerText(); });
      await step('all', async () => { await press(page.getByTestId('tasks-status-all')); await shot('all'); return list(); });
      await step('filter', async () => { await page.getByTestId('tasks-filter').fill('post'); await shot('filtered'); const t = await list(); await page.getByTestId('tasks-filter').fill(''); return t; });
      await step('note', async () => { await visit(page, `/notes/${ids['Garden Plan']}`); await page.locator('.pm-due').first().waitFor({ timeout: 30_000 }); await shot('note'); return page.locator('.pm-due').evaluateAll((all) => all.map((e) => [e.textContent, (e as HTMLElement).dataset['due'] ?? ''])); });
      await step('chip', async () => { await press(page.locator('.pm-due').nth(1)); await picker.waitFor(); await shot('note-menu'); await press(picker.getByRole('button', { name: /^Today/ })); await page.waitForTimeout(400); await shot('note-today'); return [await focus(), await page.locator('.pm-due').allTextContents()]; });
      await step('slash', async () => { await press(page.getByText('Mend the gate', { exact: true })); await page.keyboard.press('End'); await page.keyboard.type(' /due'); await shot('slash'); await page.keyboard.press('Enter'); await picker.waitFor(); await shot('slash-menu'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await page.waitForTimeout(400); await page.keyboard.type('!'); return [await focus(), await page.locator('.ProseMirror').innerText()]; });
      await step('undo in note', async () => { await page.keyboard.press('ControlOrMeta+Z'); await page.keyboard.press('ControlOrMeta+Z'); return page.locator('.ProseMirror').innerText(); });
      await step('shortcut, no task', async () => { await press(page.getByText('Spring', { exact: true }).last()); await page.keyboard.press('ControlOrMeta+Shift+D'); return picker.count(); });
      await step('@due', async () => { await setPlugin(page, 'app.penmoss.dates', true); await visit(page, `/notes/${ids['Errands']}`); await press(page.getByText('Return the library books', { exact: true })); await page.keyboard.press('End'); await page.keyboard.type(' @due next fri'); await page.waitForTimeout(900); await shot('at-due'); await page.keyboard.press('Enter'); await page.waitForTimeout(400); await shot('at-due-done'); return page.locator('.pm-due').allTextContents(); });
      await step('source', async () => { await page.keyboard.press('ControlOrMeta+Shift+M'); await page.waitForTimeout(500); await shot('source'); });
    });
  });
}
