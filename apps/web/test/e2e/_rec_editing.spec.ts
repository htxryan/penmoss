// Temporary recording for the manual testing guide (not committed): Find and Replace, folding, table editing.
import { expect, seeded, test, type Page } from './fixtures';
import { caption, stepper } from './_rec';
import { SEED } from './_rec_seed';
import { FIND, FIND_NEXT, FIND_PREVIOUS, FIND_REPLACE, FOLD, UNFOLD } from './keys';

test.use({ actionTimeout: 10_000, viewport: { width: 1440, height: 900 }, video: { mode: 'on', size: { width: 1440, height: 900 } }, seed: SEED });

const idOf = (ids: readonly string[], title: string) => ids[SEED.notes.findIndex((n) => n.title === title)]!;
const editor = (page: Page) => page.getByTestId('note-body').locator('.ProseMirror');
const count = (page: Page) => page.getByTestId('find-count');

test('record: Editing', async ({ page, notebook }) => {
  test.setTimeout(900_000);
  const nb = seeded(notebook);
  const step = stepper(page, 'editing', 'B');
  const open = async (title: string) => {
    await page.goto(`/notes/${idOf(nb.noteIds, title)}`);
    await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    await page.waitForTimeout(600);
  };
  await open('Long Read');
  await caption(page, 'Find and Replace, folding, table editing (PEN-360, 361, 364) · Browser');
  await page.waitForTimeout(2000);

  await step('f1', '⌘F finds in the note: every match marked, the current one stronger, “2 of 5”', async () => {
    await editor(page).click();
    await page.keyboard.press(FIND);
    await expect(page.getByTestId('find-query')).toBeFocused();
    await page.getByTestId('find-query').fill('seed');
    await expect(count(page)).toHaveText(/^\d+ of 24$/);
    await expect(editor(page).locator('.pm-find-match').first()).toBeVisible();
    await page.waitForTimeout(1200);
  });
  await step('f2', '⌥⌘F opens Replace; ⌘G and ⇧⌘G step; Graph is now ⌥⌘G', async () => {
    const first = await count(page).textContent();
    await page.keyboard.press(FIND_NEXT);
    await expect(count(page)).not.toHaveText(first!);
    await page.waitForTimeout(700);
    await page.keyboard.press(FIND_PREVIOUS);
    await expect(count(page)).toHaveText(first!);
    await page.keyboard.press(FIND_REPLACE);
    await expect(page.getByTestId('find-replacement')).toBeFocused();
    await page.waitForTimeout(1200);
  });
  await step('f3', 'Find Options: Match Case, Whole Word, Regular Expression with $1', async () => {
    await page.getByTestId('find-options').click();
    await page.getByTestId('find-option-matchCase').click();
    await expect(count(page)).toHaveText(/of 18$/);
    await page.waitForTimeout(900);
    await page.getByTestId('find-options').click();
    await page.getByTestId('find-option-matchCase').click();
    await page.getByTestId('find-query').fill('Bed');
    await page.getByTestId('find-options').click();
    await page.getByTestId('find-option-wholeWord').click();
    await expect(count(page)).toHaveText(/of 6$/);
    await page.getByTestId('find-options').click();
    await page.getByTestId('find-option-wholeWord').click();
    await page.getByTestId('find-options').click();
    await page.getByTestId('find-option-regex').click();
    await page.getByTestId('find-query').fill('seed (\\w+)');
    await expect(count(page)).toHaveText(/of 24$/);
    await page.getByTestId('find-replacement').fill('$1 seeds');
    await page.waitForTimeout(900);
  });
  await step('f4', 'Replace, and Replace All… asks first and is one Undo', async () => {
    await page.getByTestId('find-replace').click();
    await expect(count(page)).toHaveText(/of 23$/);
    await expect(editor(page)).toContainText('catalogue seeds arrived');
    await page.getByTestId('find-replace-all').click();
    const confirm = page.getByTestId('find-replace-all-confirm');
    await expect(confirm.getByRole('heading')).toHaveText('Replace All 23 Matches?');
    await page.waitForTimeout(1300);
    await confirm.getByRole('button', { name: 'Replace All' }).click();
    await expect(count(page)).toHaveText('No Matches');
    await expect(editor(page)).toContainText('drill seeds');
    await page.waitForTimeout(900);
    await page.getByTestId('find-close').click();
    await page.keyboard.press('ControlOrMeta+KeyZ');
    await expect(editor(page)).toContainText('seed drill');
    await expect(editor(page)).toContainText('catalogue seeds arrived');
  });
  await step('f5', 'Find works in the markdown source view', async () => {
    await page.keyboard.press('ControlOrMeta+Shift+KeyM');
    await expect(page.getByTestId('note-markdown-body')).toBeVisible();
    await page.keyboard.press(FIND);
    await page.getByTestId('find-options').click();
    await page.getByTestId('find-option-regex').click().catch(() => undefined);
    await page.getByTestId('find-query').fill('Chapter');
    await expect(count(page)).toHaveText(/of 6$/);
    await page.waitForTimeout(1300);
    await page.getByTestId('find-close').click();
    await page.keyboard.press('ControlOrMeta+Shift+KeyM');
  });
  await step('f7', 'Chevrons fold headings and list items with children; the ellipsis unfolds', async () => {
    const bed = editor(page).locator('li', { hasText: 'Bed 3' }).first();
    await bed.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await bed.locator('p').first().hover();
    await page.waitForTimeout(600);
    const blocked = await bed.locator('.pm-fold-toggle').first().click({ timeout: 2500 }).then(() => false, () => true);
    if (blocked) {
      await caption(page, 'Bug: while the note’s text isn’t focused (here Find had it), the chevron shows but a click does nothing. Clicking into the text first…', 'fail');
      await page.waitForTimeout(2600);
      await bed.locator('p').first().click();
      await bed.locator('p').first().hover();
      await bed.locator('.pm-fold-toggle').first().click();
    }
    await expect(bed.locator('.pm-fold-ellipsis')).toBeVisible();
    await page.waitForTimeout(900);
    const h = editor(page).locator('h2', { hasText: 'Chapter 2' });
    await h.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await h.hover();
    await h.locator('.pm-fold-toggle').click();
    await expect(editor(page).getByText('Bed 2', { exact: true })).toBeHidden();
    await page.waitForTimeout(1200);
    await h.locator('.pm-fold-ellipsis').click();
    await expect(editor(page).getByText('Bed 2', { exact: true })).toBeVisible();
    if (blocked) throw new Error('Chevrons take no click while the text isn’t focused (just opened, or after Find or the title)');
  });
  await step('f8', '⌥⌘[ and ⌥⌘] fold and unfold; Fold All and Unfold All in the note menu', async () => {
    await editor(page).locator('li', { hasText: 'Bed 3' }).first().locator('p').first().click();
    await page.keyboard.press(FOLD);
    await page.waitForTimeout(900);
    await page.keyboard.press(UNFOLD);
    await page.waitForTimeout(900);
    await page.getByTestId('note-menu').click();
    await page.getByRole('menuitem', { name: 'Fold All', exact: true }).click();
    await expect(editor(page).getByText('Bed 4', { exact: true })).toBeHidden();
    await page.waitForTimeout(1300);
    await page.getByTestId('note-menu').click();
    await page.getByRole('menuitem', { name: 'Unfold All', exact: true }).click();
    await expect(editor(page).getByText('Bed 4', { exact: true })).toBeVisible();
  });
  await step('f9', 'Folds stay on this device and never change the note; Find opens a folded match', async () => {
    await page.getByTestId('note-menu').click();
    await page.getByRole('menuitem', { name: 'Fold All', exact: true }).click();
    await page.keyboard.press('ControlOrMeta+Shift+KeyM');
    await expect(page.getByTestId('note-markdown-body')).toContainText('## Chapter 5');
    await expect(page.getByTestId('note-markdown-body')).not.toContainText('fold');
    await page.waitForTimeout(1200);
    await page.keyboard.press('ControlOrMeta+Shift+KeyM');
    await editor(page).locator('h1').first().click();
    await page.keyboard.press(FIND);
    await page.getByTestId('find-query').fill('Path 5');
    await expect(editor(page).getByText('Path 5', { exact: true })).toBeVisible();
    await page.waitForTimeout(1300);
    await page.getByTestId('find-close').click();
  });
  await step('f10', 'Tables: Enter goes down (adds a row at the end), Shift+Enter breaks the line, Tab moves across', async () => {
    await open('Errands');
    await editor(page).click();
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('| Bed | Crop |');
    await page.keyboard.press('Enter');
    for (const bed of ['North', 'South', 'Pots']) {
      await page.keyboard.type(bed);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(300);
    }
    await page.keyboard.press('Backspace');
    const table = editor(page).locator('.pm-table');
    await expect(table.locator('tr td:first-child')).toHaveText(['North', 'South', 'Pots', '']);
    await table.locator('tr').nth(1).locator('td').first().click();
    await page.keyboard.press('Tab');
    await page.keyboard.type('Tomatoes');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('Sungold');
    await expect(table.locator('tr').nth(1).locator('td').nth(1).locator('br')).toHaveCount(1);
    await page.keyboard.press('Shift+Tab');
    await page.waitForTimeout(900);
  });
  await step('f11', 'Row and column grips: drag to reorder', async () => {
    const table = editor(page).locator('.pm-table');
    const grips = table.locator('.pm-table-grip-row');
    const pots = (await grips.nth(2).boundingBox())!;
    const north = (await table.locator('tr').nth(1).boundingBox())!;
    await page.mouse.move(pots.x + pots.width / 2, pots.y + pots.height / 2);
    await page.mouse.down();
    await page.mouse.move(pots.x + pots.width / 2, north.y + 4, { steps: 8 });
    await page.waitForTimeout(600);
    await page.mouse.up();
    await expect(table.locator('tr td:first-child')).toHaveText(['Pots', 'North', 'South', '']);
    const cg = table.locator('.pm-table-grip-column');
    const crop = (await cg.nth(1).boundingBox())!;
    const bed = (await cg.nth(0).boundingBox())!;
    await page.mouse.move(crop.x + crop.width / 2, crop.y + crop.height / 2);
    await page.mouse.down();
    await page.mouse.move(bed.x + 4, crop.y + crop.height / 2, { steps: 8 });
    await page.waitForTimeout(600);
    await page.mouse.up();
    await expect(table.locator('tr').first().locator('th')).toHaveText(['Crop', 'Bed']);
  });
  await step('f12', 'Toolbar: Move Row Up/Down, Move Column Left/Right, Align; each move is one Undo', async () => {
    const table = editor(page).locator('.pm-table');
    await table.locator('tr').nth(1).locator('td').nth(1).click();
    await table.getByRole('button', { name: 'Move Row Down' }).click();
    await expect(table.locator('tr td:nth-child(2)')).toHaveText(['North', 'Pots', 'South', '']);
    await page.waitForTimeout(700);
    await page.keyboard.press('ControlOrMeta+KeyZ');
    await expect(table.locator('tr td:nth-child(2)')).toHaveText(['Pots', 'North', 'South', '']);
    await table.locator('tr').nth(1).locator('td').nth(1).click();
    await table.getByRole('button', { name: 'Move Column Left' }).click();
    await expect(table.locator('tr').first().locator('th')).toHaveText(['Bed', 'Crop']);
    await page.waitForTimeout(700);
    await table.getByRole('button', { name: 'Align Centre' }).click().catch(async () => table.getByRole('button', { name: 'Align Center' }).click());
    await page.waitForTimeout(700);
    await table.getByRole('button', { name: 'Align Right' }).click();
    await expect(table.getByRole('button', { name: 'Align Right' })).toHaveAttribute('aria-pressed', 'true');
  });
  await step('f13', 'Drag a header’s right edge to resize; double-click resets', async () => {
    const table = editor(page).locator('.pm-table');
    const handle = table.locator('.pm-table-grip-resize').first();
    const header = table.locator('th').first();
    const before = (await header.boundingBox())!.width;
    const edge = (await handle.boundingBox())!;
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height - 4);
    await page.mouse.down();
    await page.mouse.move(edge.x + edge.width / 2 + 140, edge.y + edge.height - 4, { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => (await header.boundingBox())!.width).toBeGreaterThan(before + 80);
    await page.waitForTimeout(1200);
    await handle.dblclick();
    await expect.poll(async () => (await header.boundingBox())!.width).toBeLessThan(before + 20);
  }, 1800);
  await caption(page, 'End of Editing · Browser');
  await page.waitForTimeout(1500);
});
