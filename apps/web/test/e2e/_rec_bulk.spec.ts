// Temporary recording for the manual testing guide (not committed): Bases bulk actions, PEN-352.
import { expect, seeded, test, type Page } from './fixtures';
import { caption, stepper } from './_rec';
import { SEED } from './_rec_seed';

test.use({ actionTimeout: 10_000, viewport: { width: 1440, height: 900 }, video: { mode: 'on', size: { width: 1440, height: 900 } }, seed: SEED });

const rows = (page: Page) => page.getByTestId('base-row');
const rowOf = (page: Page, title: string) => rows(page).filter({ has: page.locator('.bx-title', { hasText: title }) });
const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) });

test('record: Bases bulk actions', async ({ page, notebook }) => {
  test.setTimeout(600_000);
  const nb = seeded(notebook);
  const step = stepper(page, 'bulk', 'B');
  const bar = page.getByTestId('base-bulk-bar');
  const count = bar.getByTestId('base-bulk-count');
  await page.goto(`/notes/${nb.noteIds[0]}`);
  await expect(rows(page)).toHaveCount(4, { timeout: 30_000 });
  await caption(page, 'Bases: select several rows and act on them (PEN-352) · Browser');
  await page.waitForTimeout(2000);

  await step('b1', 'Checkboxes select; Shift-click selects a range; ⌘-click toggles one', async () => {
    await rowOf(page, 'Dune').getByTestId('base-row-select').click();
    await expect(count).toHaveText('1 Selected');
    await page.waitForTimeout(700);
    await rowOf(page, 'The Overstory').getByTestId('base-row-select').click({ modifiers: ['Shift'] });
    await expect(count).toHaveText('4 Selected');
    await page.waitForTimeout(900);
    await rowOf(page, 'Piranesi').getByTestId('base-row-select').click({ modifiers: ['Meta'] });
    await expect(count).toHaveText('3 Selected');
    await page.waitForTimeout(900);
    await page.keyboard.press('Escape');
    await expect(bar).toBeHidden();
  });
  if (await bar.isVisible()) await bar.getByTestId('base-bulk-clear').click();
  await step('b3', 'Board and Cards select the same way', async () => {
    await tab(page, 'Board').click();
    await expect(page.getByTestId('base-board')).toBeVisible();
    await page.getByTestId('base-card').filter({ hasText: 'Dune' }).getByTestId('base-card-select').click();
    await page.getByTestId('base-card').filter({ hasText: 'Middlemarch' }).getByTestId('base-card-select').click();
    await expect(count).toHaveText('2 Selected');
    await page.waitForTimeout(1000);
    await tab(page, 'Cards').click();
    await expect(page.getByTestId('base-cards')).toBeVisible();
    await page.getByTestId('base-gcard').first().getByTestId('base-card-select').click();
    await expect(count).toHaveText('1 Selected');
    await page.waitForTimeout(800);
    await bar.getByTestId('base-bulk-clear').click();
    await tab(page, 'Table').click();
    await expect(rows(page)).toHaveCount(4);
  });
  const pick = async (...titles: string[]) => {
    for (const t of titles) await rowOf(page, t).getByTestId('base-row-select').click();
    await expect(count).toHaveText(`${titles.length} Selected`);
  };
  await step('b4', 'Set Property…: Set and Clear on every selected note, each undone in one click', async () => {
    await pick('Dune', 'Piranesi');
    await bar.getByTestId('base-bulk-property').click();
    const dlg = page.getByTestId('base-bulk-property-dialog');
    await dlg.getByTestId('base-bulk-property-name').selectOption('status');
    await dlg.getByRole('button', { name: 'To Read', exact: true }).click();
    await page.waitForTimeout(800);
    await dlg.getByTestId('base-bulk-property-apply').click();
    await expect(rowOf(page, 'Piranesi')).toContainText('To Read');
    await page.waitForTimeout(1200);
    await page.getByTestId('base-bulk-undo').click();
    await expect(rowOf(page, 'Piranesi')).toContainText('Finished');
    await page.waitForTimeout(1000);
    await bar.getByTestId('base-bulk-property').click();
    await dlg.getByTestId('base-bulk-property-name').selectOption('author');
    await dlg.getByTestId('base-bulk-property-op').selectOption({ label: 'Clear' });
    await page.waitForTimeout(800);
    await dlg.getByTestId('base-bulk-property-apply').click();
    await expect(rowOf(page, 'Dune')).not.toContainText('Frank Herbert');
    await page.waitForTimeout(1200);
    await page.getByTestId('base-bulk-undo').click();
    await expect(rowOf(page, 'Dune')).toContainText('Frank Herbert');
  });
  await step('b5', 'Add Tag… and Remove Tag… on the selection', async () => {
    if (!(await bar.isVisible())) await pick('Dune', 'Piranesi');
    await page.getByTestId('base-bulk-tags').click();
    await page.getByRole('menuitem', { name: 'Add Tag…' }).click();
    const dlg = page.getByRole('dialog').last();
    await dlg.getByLabel('Find or Type a Tag').fill('classic');
    await page.waitForTimeout(700);
    const radio = dlg.getByRole('radio', { name: /classic/ }).first();
    if (await radio.isVisible().catch(() => false)) await radio.check();
    await dlg.getByRole('button', { name: 'Add Tag' }).click();
    await expect(dlg).toBeHidden();
    await expect(rowOf(page, 'Dune')).toBeVisible();
    await page.waitForTimeout(1200);
    await page.getByTestId('base-bulk-tags').click();
    await page.getByRole('menuitem', { name: 'Remove Tag…' }).click();
    const dlg2 = page.getByRole('dialog').last();
    await dlg2.getByRole('radio', { name: /classic/ }).first().check();
    await page.waitForTimeout(1000);
    await dlg2.getByRole('button', { name: 'Remove Tag' }).click();
    await expect(dlg2).toBeHidden();
  });
  await step('b6', 'Move to Folder… moves them all', async () => {
    if (!(await bar.isVisible())) await pick('Dune', 'Piranesi');
    await bar.getByTestId('base-bulk-move').click();
    const dlg = page.getByRole('dialog').last();
    await dlg.getByPlaceholder('Find a folder…').fill('Work');
    await page.waitForTimeout(700);
    await dlg.getByText('Work', { exact: true }).first().click();
    const move = dlg.getByRole('button', { name: 'Move' });
    if (await move.isVisible().catch(() => false)) await move.click();
    await expect(rows(page)).toHaveCount(2, { timeout: 15_000 });
  });
  await step('b7', 'Move to Trash asks first, then Undo restores them', async () => {
    await pick('Middlemarch', 'The Overstory');
    await bar.getByTestId('base-bulk-trash').click();
    const confirm = page.getByTestId('base-bulk-trash-confirm');
    await expect(confirm).toBeVisible();
    await page.waitForTimeout(1200);
    await confirm.getByRole('button', { name: /Move to Trash/ }).click();
    await expect(rows(page)).toHaveCount(0, { timeout: 15_000 });
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: 'Undo' }).first().click();
    await expect(rows(page)).toHaveCount(2, { timeout: 15_000 });
  });
  await step('b8', 'Board: move several selected cards with Move To…', async () => {
    await tab(page, 'Board').click();
    const cards = page.getByTestId('base-card');
    await cards.filter({ hasText: 'Middlemarch' }).getByTestId('base-card-select').click();
    await cards.filter({ hasText: 'The Overstory' }).getByTestId('base-card-select').click();
    await expect(count).toHaveText('2 Selected');
    await cards.filter({ hasText: 'Middlemarch' }).getByTestId('base-card-menu').click();
    await page.waitForTimeout(800);
    await page.getByRole('menuitem', { name: /Reading/ }).first().click();
    const lane = page.getByTestId('base-lane').filter({ hasText: /^Reading/ });
    await expect(page.getByTestId('base-board')).toBeVisible();
    await page.waitForTimeout(1500);
    const inReading = page.locator('[data-testid="base-lane"]', { hasText: 'Reading' });
    await expect(inReading.first()).toContainText('Middlemarch');
    await expect(inReading.first()).toContainText('The Overstory');
    void lane;
  }, 2200);
  await caption(page, 'End of Bases bulk actions · Browser');
  await page.waitForTimeout(1500);
});
