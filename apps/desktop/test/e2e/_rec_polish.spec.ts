// Temporary recording for the manual testing guide (not committed): polish items on the Mac.
import { expect, test, type Page } from '@playwright/test';
import { removeDataDirs, turnOnPlugins } from './support';
import { caption, openNote, start } from './_rec_mac';

test.afterAll(() => removeDataDirs());

const tree = (page: Page) => page.getByRole('tree', { name: 'Folders and notes' });

/** Whether the element's centre is really it on screen (not cut off or covered). */
async function onTop(page: Page, selector: string, text: string) {
  return page.evaluate(
    ({ selector, text }) => {
      const el = [...document.querySelectorAll<HTMLElement>(selector)].find((e) => e.textContent?.trim() === text);
      if (!el) return 'missing';
      const r = el.getBoundingClientRect();
      if (r.bottom > window.innerHeight || r.right > window.innerWidth) return 'off screen';
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit && (el === hit || el.contains(hit) || hit.contains(el)) ? 'ok' : `covered by ${hit?.className}`;
    },
    { selector, text },
  );
}

test('record: Polish', async ({}, testInfo) => {
  test.setTimeout(600_000);
  const s = await start('polish', 'Polish: key chips, table dropdowns and headers, the sync dot, page anchors', testInfo);
  const { page, step } = s;
  await turnOnPlugins(page, ['app.penmoss.note-keys', 'app.penmoss.pages']);
  await step('p1', 'Key chips (PEN-123 style) are a little wider, with a softer hover', async () => {
    const work = tree(page).getByRole('treeitem', { name: 'Work', exact: true });
    await work.click({ button: 'right' });
    await page.getByTestId('folder-menu-keys').click();
    await page.getByTestId('folder-key-prefix').fill('PEN');
    await page.waitForTimeout(700);
    await page.getByTestId('folder-keys-save').click();
    await work.hover();
    await work.getByTestId('folder-row-new').click();
    await page.getByTestId('folder-new-note').click();
    const chip = page.getByTestId('note-key-chip');
    await expect(chip).toHaveText('PEN-1');
    await page.getByTestId('note-title').fill('Fence Repair');
    await page.waitForTimeout(800);
    const before = await chip.evaluate((e) => getComputedStyle(e).backgroundColor);
    await chip.hover();
    await page.waitForTimeout(1200);
    const after = await chip.evaluate((e) => getComputedStyle(e).backgroundColor);
    const pad = await chip.evaluate((e) => getComputedStyle(e).paddingLeft);
    await caption(page, `P1 · chip padding ${pad}; background ${before} → ${after} on hover`);
    await page.waitForTimeout(2200);
  });
  await step('p2', 'A Select dropdown on a base table’s last row is not clipped by the table', async () => {
    await openNote(page, 'Reading', 'Books');
    const last = page.getByTestId('base-row').filter({ hasText: 'The Overstory' });
    await last.locator('.bx-choice').click();
    await page.waitForTimeout(900);
    const verdict = await onTop(page, '[role="option"], [role="menuitemradio"], [role="menuitem"]', 'Finished');
    await page.waitForTimeout(1200);
    await page.keyboard.press('Escape');
    expect(verdict).toBe('ok');
  });
  await step('p3', 'Column headers keep their height on hover (no jump)', async () => {
    const head = page.getByTestId('base-column').filter({ hasText: 'author' }).first();
    const h1 = (await head.boundingBox())!.height;
    await head.hover();
    await page.waitForTimeout(900);
    const h2 = (await head.boundingBox())!.height;
    await page.mouse.move(700, 700);
    await page.waitForTimeout(600);
    await caption(page, `P3 · header height ${h1}px, ${h2}px on hover`);
    await page.waitForTimeout(1500);
    expect(h2).toBe(h1);
  });
  await step('p4', 'Click the notebook’s sync dot: it syncs now', async () => {
    const dot = page.getByTestId('section-sync').first();
    await dot.scrollIntoViewIfNeeded();
    await dot.hover();
    await page.waitForTimeout(900);
    await dot.click();
    await expect(dot).toHaveAttribute('data-state', /sync|push|pull|check|synced/, { timeout: 10_000 });
    await expect(dot).toHaveAttribute('data-state', 'synced', { timeout: 30_000 });
  });
  await step('p5', 'In a Page, a #anchor link scrolls to it and never blanks the page', async () => {
    await openNote(page, 'Projects', 'Garden', 'Garden Dashboard');
    const find = async () => {
      for (const f of page.frames()) {
        if (await f.getByText('Jump to the End').count().catch(() => 0)) return f;
      }
      return null;
    };
    await expect.poll(find, { timeout: 30_000 }).not.toBeNull();
    const frame = (await find())!;
    await page.waitForTimeout(1000);
    await frame.getByText('Jump to the End').click();
    await page.waitForTimeout(1500);
    const top = await frame.locator('#end').evaluate((e) => e.getBoundingClientRect().top);
    const height = await frame.evaluate(() => window.innerHeight);
    expect(top).toBeLessThan(height);
    await expect(frame.getByText('Harvest')).toHaveCount(1);
    await expect(frame.locator('body')).toBeVisible();
  }, 2200);
  await s.stop();
});
