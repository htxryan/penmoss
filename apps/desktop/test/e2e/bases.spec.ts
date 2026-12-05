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

// PEN-269 (Bases T6) in the Mac app: a base made from the palette, its columns shown, a column's
// filter, a cell edited in the Table, and the note's file and the .base file in the repository.

const opened: Launched[] = [];

test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
});
test.afterAll(() => removeDataDirs());

const metadata = (page: Page) => page.getByRole('complementary', { name: 'Metadata' });
const table = (page: Page) => page.getByTestId('base-table');
const names = (page: Page) => table(page).getByTestId('base-row').locator('.bx-title span');
const column = (page: Page, id: string) =>
  table(page).locator(`[data-testid="base-column"][data-column="${id}"]`);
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

test('a base: made, its columns shown, filtered, a cell edited, and both files in git', async () => {
  test.setTimeout(240_000);
  const launched = await launch();
  opened.push(launched);
  const { app, page, errors } = launched;
  await mainBounds(app, { x: 0, y: 0, width: 1440, height: 900 });
  const { name, remote } = await gitNotebook(launched, 'Personal');

  const dune = await newNote(page, 'Dune', 'A desert planet.');
  await addProperty(page, 'status', 'Text', 'Reading');
  await addProperty(page, 'rating', 'Number', '4');
  await newNote(page, 'Piranesi', 'A house of halls.');
  await addProperty(page, 'status', 'Text', 'Finished');

  // New Base, from the palette: its steps (PEN-274), skipped for the blank Table of the
  // notebook's notes, then named.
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
  await expect(names(page)).toContainText(['Dune', 'Piranesi'], { timeout: 30_000 });
  // The header (PEN-278): the view's stats, every note in the notebook (the two books and the
  // first run's two).
  await expect(page.getByTestId('base-count')).toHaveText(/^4 Notes · Updated /);
  await page.screenshot({ path: test.info().outputPath('base-header.png') });

  // Properties…: status and rating as columns.
  await page.getByTestId('base-options').click();
  await page.getByRole('menuitem', { name: /^Properties…/ }).click();
  const props = page.getByTestId('base-properties');
  await props.locator('[data-property="status"]').getByRole('checkbox').check();
  await props.locator('[data-property="rating"]').getByRole('checkbox').check();
  await page.keyboard.press('Escape');
  await expect(column(page, 'status')).toBeVisible();

  // The status column's filter: contains "Read", so only Dune.
  await column(page, 'status')
    .getByRole('button', { name: /^Filter status/ })
    .click();
  const filter = page.getByTestId('base-column-filter');
  await filter.getByRole('button', { name: 'Add Condition' }).click();
  await filter.getByRole('combobox', { name: 'Operator' }).selectOption('Contains');
  await filter.getByRole('textbox', { name: 'Value' }).fill('Read');
  await filter.getByRole('textbox', { name: 'Value' }).press('Enter');
  await expect(names(page)).toHaveText(['Dune']);
  await page.keyboard.press('Escape');
  await holdForProof(page);

  // Dune's rating, edited in its cell.
  await cell(page, 'Dune', 'rating').getByRole('button').click();
  await cell(page, 'Dune', 'rating').getByRole('spinbutton').fill('5');
  await cell(page, 'Dune', 'rating').getByRole('spinbutton').press('Enter');
  await expect(cell(page, 'Dune', 'rating')).toHaveText('5');
  await holdForProof(page);

  // A Board, lanes from status: Piranesi dragged from Finished to Reading (PEN-270).
  await page.getByTestId('base-add-view').click();
  const box = page.getByTestId('base-new-view');
  await box.getByRole('textbox', { name: 'View Name' }).fill('By Status');
  await box.locator('label', { hasText: 'Board' }).click();
  await box.getByRole('button', { name: 'Add View' }).click();
  await page.getByRole('button', { name: 'Choose Lanes From…' }).click();
  await page.getByTestId('base-view-settings').getByLabel('Lanes From').selectOption('status');
  await page.keyboard.press('Escape');
  const lane = (value: string) => page.locator(`[data-testid="base-lane"][data-lane="${value}"]`);
  await expect(lane('Finished').getByTestId('base-card')).toHaveText(/Piranesi/);
  await lane('Finished')
    .getByTestId('base-card')
    .filter({ hasText: 'Piranesi' })
    .dragTo(lane('Reading'));
  await expect(lane('Reading').getByTestId('base-card')).toHaveCount(2);
  await expect(lane('Finished')).toHaveCount(0);
  await holdForProof(page);

  // In the repository: the note's file with the new rating, and the base's file with its filter.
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
  expect(repositoryFile(remote, 'Dune.md')).toMatch(/^status: Reading$/m);
  await expect
    .poll(() => repositoryFile(remote, 'Piranesi.md'), { timeout: 60_000 })
    .toMatch(/^status: Reading$/m);
  const base = repositoryFile(remote, 'Reading.base');
  expect(base).toContain('status.contains("Read")');
  expect(base).toContain('- rating');
  expect(base).toContain('type: kanban');
  await go(page, `/notes/${dune}`);
  expect(errors).toEqual([]);
});
