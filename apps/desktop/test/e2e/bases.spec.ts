import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  go,
  gitNotebook,
  holdForProof,
  launch,
  mainBounds,
  newNote,
  removeDataDirs,
  repositoryFile,
  repositoryFiles,
  type Launched,
} from './support';

// PEN-269 (Bases T6) Mac smoke: a base made from the palette, a cell edited, and both the note's
// .md file and the .base file committed to the real git repository. Full Bases UI interactions
// (columns, filters, Board drag-drop) live in apps/web/test/e2e/bases.spec.ts.

const opened: Launched[] = [];

test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
});
test.afterAll(() => removeDataDirs());

const metadata = (page: Page) => page.getByRole('complementary', { name: 'Metadata' });
const table = (page: Page) => page.getByTestId('base-table');
const names = (page: Page) => table(page).getByTestId('base-row').locator('.bx-title span');
const cell = (page: Page, title: string, id: string): Locator =>
  table(page)
    .getByTestId('base-row')
    .filter({ has: page.locator('.bx-title', { hasText: title }) })
    .locator(`[role="gridcell"][data-column="${id}"]`);

/** Add Property… in the note's Metadata, and its first value. */
async function addProperty(page: Page, name: string, type: string, value: string) {
  const panel = metadata(page);
  await panel.getByTestId('property-add').click();
  await panel.getByTestId('property-form-name').fill(name);
  await panel.getByTestId('property-form-type').selectOption({ label: type });
  await panel.getByTestId('property-form-submit').click();
  const field = panel
    .locator(`[data-testid="property"][data-property="${name}"]`)
    .getByTestId('property-value');
  await field.fill(value);
  await field.press('Enter');
}

/** Runs a command from the palette by its name. */
async function runCommand(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await expect(palette).toBeVisible();
  await palette.getByRole('combobox', { name: 'Command Palette' }).fill(name);
  await expect(palette.getByRole('option').first()).toContainText(name);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
}

test('a base: made, a cell edited, and both .md and .base files pushed to real git', async () => {
  test.setTimeout(180_000);
  const launched = await launch();
  opened.push(launched);
  const { app, page, errors } = launched;
  await mainBounds(app, { x: 0, y: 0, width: 1440, height: 900 });
  const { name, remote } = await gitNotebook(launched, 'Personal');

  const dune = await newNote(page, 'Dune', 'A desert planet.');
  await addProperty(page, 'rating', 'Number', '4');

  // New Base, from the palette: skipped for the blank Table, then named.
  await runCommand(page, 'New Base');
  await expect(page.getByTestId('new-base-dialog')).toBeVisible();
  await page.getByTestId('new-base-blank').click();
  await expect(page.getByTestId('base-page')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('base-menu').click();
  await page.getByRole('menuitem', { name: 'Rename Base' }).click();
  await page.getByRole('textbox', { name: 'Base Name' }).fill('Reading');
  await page.getByRole('textbox', { name: 'Base Name' }).press('Enter');
  await expect(
    page.getByTestId('base-page').getByRole('heading', { name: 'Reading' }),
  ).toBeVisible();
  await expect(names(page)).toContainText(['Dune'], { timeout: 30_000 });

  // Show rating column and edit Dune's rating in the table cell.
  await page.getByTestId('base-options').click();
  await page.getByRole('menuitem', { name: /^Properties…/ }).click();
  await page
    .getByTestId('base-properties')
    .locator('[data-property="rating"]')
    .getByRole('checkbox')
    .check();
  await page.keyboard.press('Escape');
  await cell(page, 'Dune', 'rating').getByRole('button').click();
  await cell(page, 'Dune', 'rating').getByRole('spinbutton').fill('5');
  await cell(page, 'Dune', 'rating').getByRole('spinbutton').press('Enter');
  await expect(cell(page, 'Dune', 'rating')).toHaveText('5');
  await holdForProof(page);

  // In the real git repository: the note's file with the new rating, and the .base file.
  await go(page, '/settings/git-notebooks');
  await page.getByTestId('git-notebook-row').filter({ hasText: name }).click();
  const card = page.getByTestId('git-notebook').filter({ hasText: name });
  await expect
    .poll(
      async () => {
        await card.getByTestId('git-sync-now').click();
        await expect(card.getByTestId('git-status')).toHaveAttribute('data-phase', 'synced', {
          timeout: 30_000,
        });
        return repositoryFiles(remote);
      },
      { timeout: 90_000, intervals: [2_000] },
    )
    .toEqual(expect.arrayContaining(['Dune.md', 'Reading.base']));
  await expect
    .poll(() => repositoryFile(remote, 'Dune.md'), { timeout: 60_000 })
    .toMatch(/^rating: 5$/m);
  expect(repositoryFile(remote, 'Reading.base')).toContain('- rating');
  await go(page, `/notes/${dune}`);
  expect(errors).toEqual([]);
});
