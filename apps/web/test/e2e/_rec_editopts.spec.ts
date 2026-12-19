// Temporary recheck for the manual testing guide (not committed): Edit Options on a just-picked option (7fc8d55f).
import { expect, seeded, test, type Page } from './fixtures';
import { caption, stepper } from './_rec';
import { SEED } from './_rec_seed';

test.use({ actionTimeout: 10_000, viewport: { width: 1440, height: 900 }, video: { mode: 'on', size: { width: 1440, height: 900 } }, seed: SEED });
const idOf = (ids: readonly string[], title: string) => ids[SEED.notes.findIndex((n) => n.title === title)]!;
const meta = (page: Page) => page.getByRole('complementary', { name: 'Metadata' });
const picker = (page: Page) => meta(page).locator('[data-testid="property"][data-property="status"]').getByTestId('option-picker');

export async function deleteJustPicked(page: Page) {
  if (!(await meta(page).isVisible().catch(() => false))) await page.getByTestId('note-tab-info').click();
  await expect(picker(page)).toBeVisible({ timeout: 15_000 });
  await expect(picker(page).locator('.opt-chip')).toHaveText('Finished');
  await page.waitForTimeout(900);
  await picker(page).click();
  await page.getByTestId('option-menu').getByTestId('option').filter({ hasText: 'To Read' }).click();
  await expect(picker(page).locator('.opt-chip')).toHaveText('To Read');
  await meta(page).locator('[data-testid="property"][data-property="status"]').getByTestId('property-name').click();
  await page.getByTestId('property-edit-options').click();
  const dialog = page.getByTestId('edit-options');
  const rows = dialog.getByTestId('edit-option');
  await expect(rows.first()).toBeVisible();
  const i = await rows.evaluateAll((els) => els.findIndex((e) => (e.querySelector('[data-testid="edit-option-name"]') as HTMLInputElement | null)?.value === 'To Read'));
  expect(i).toBeGreaterThanOrEqual(0);
  await rows.nth(i).getByTestId('edit-option-delete').click();
  await dialog.getByTestId('edit-option-delete-confirm').click();
  await page.waitForTimeout(700);
  await dialog.getByTestId('edit-options-save').click();
  await expect(dialog).toHaveCount(0);
  await expect(picker(page)).toHaveAccessibleName('status: Empty', { timeout: 3000 });
  await caption(page, 'Piranesi’s status went empty at once: the just-picked To Read was deleted');
  await page.waitForTimeout(2200);
}

test('record: Edit Options on a just-picked option', async ({ page, notebook }) => {
  test.setTimeout(300_000);
  const nb = seeded(notebook);
  const step = stepper(page, 'editopts', 'B');
  await page.goto(`/notes/${idOf(nb.noteIds, 'Piranesi')}`);
  await caption(page, 'Recheck (7fc8d55f): pick To Read, then delete it in Edit Options straight away');
  await page.waitForTimeout(1500);
  await step('eo1', 'Pick To Read, open Edit Options at once, delete To Read and save: the note goes empty at once', () => deleteJustPicked(page));
});
