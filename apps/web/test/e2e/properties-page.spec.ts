/**
 * The Properties page on the Mac and the web (PEN-377): every property with its type, notes and
 * options; Show Notes lists them; Change Type sets one for every note; Rename… renames it in every
 * note and in the bases that name it, one written in a note too; Delete… asks first, then removes it from every note.
 */
import { expect, type Page, seeded, test } from './fixtures';
import { collectErrors } from './support/app';

test.use({
  seed: {
    folders: ['Reading'],
    schema: {
      status: {
        type: 'select',
        options: [
          { value: 'Reading', colour: 'ochre' },
          { value: 'Finished', colour: 'moss' },
        ],
      },
    },
    notes: [
      {
        title: 'Dune',
        folder: 'Reading',
        properties: { status: 'Reading', rating: 5, lent: true },
      },
      { title: 'Piranesi', folder: 'Reading', properties: { status: 'Finished', rating: 4 } },
      {
        title: 'Books',
        folder: 'Reading',
        kind: 'base',
        base: {
          filters: { and: ['file.inFolder("Reading")'] },
          formulas: {},
          properties: {},
          summaries: {},
          views: [{ id: 'v1', type: 'table', name: 'Table', order: ['file.name', 'status'] }],
        },
      },
      {
        title: 'Shelf',
        markdown:
          'Finished:\n\n```base\nfilters: \'status == "Finished"\'\nviews:\n  - type: table\n    name: Done\n    order: [file.name, status]\n```\n',
      },
    ],
  },
});

const row = (page: Page, name: string) =>
  page.locator(`[data-testid="property-row"][data-property="${name}"]`);

test('the Properties page lists, retypes, renames everywhere and deletes a property', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const { noteIds } = seeded(notebook);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/properties');
  await expect(page.getByTestId('properties-page')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('property-row')).toHaveCount(3, { timeout: 30_000 });
  await expect(row(page, 'status').getByTestId('property-type')).toHaveValue('select');
  await expect(row(page, 'status').getByTestId('property-notes')).toHaveText('2');
  await expect(row(page, 'status')).toContainText('Finished');
  await expect(row(page, 'rating').getByTestId('property-type')).toHaveValue('number');
  await page.screenshot({ path: test.info().outputPath('properties.png') });
  // Its columns are its own, whichever style sheet loads last: a name keeps a wide column.
  const name = (await row(page, 'status').locator('.props-name').boundingBox())!;
  expect(name.width).toBeGreaterThanOrEqual(128);

  // Show Notes lists the notes that have it.
  await row(page, 'lent').getByTestId('property-notes').click();
  const notesDialog = page.getByTestId('properties-notes-dialog');
  await expect(notesDialog.getByRole('link')).toHaveText(['Dune']);
  await notesDialog.getByRole('button', { name: 'Close' }).click();

  // Change Type: rating a Text for every note.
  await row(page, 'rating').getByTestId('property-type').selectOption('text');
  await expect(row(page, 'rating').getByTestId('property-type')).toHaveValue('text');

  // Rename…: status is stage in both notes and in the base's column.
  await row(page, 'status').getByRole('button', { name: 'Rename status…' }).click();
  const field = page.getByTestId('property-rename');
  await field.fill('stage');
  await field.press('Enter');
  await expect(page.getByTestId('property-done-toast')).toContainText(
    'Renamed status to stage in 2 notes and 2 bases.',
  );
  await expect(row(page, 'stage').getByTestId('property-notes')).toHaveText('2');
  await expect(row(page, 'status')).toHaveCount(0);
  await expect(row(page, 'stage').getByTestId('property-type')).toHaveValue('select');

  // Delete… asks first.
  await row(page, 'lent').getByRole('button', { name: 'Delete lent…' }).click();
  const dialog = page.getByTestId('properties-delete-dialog');
  await expect(dialog).toContainText('Removes lent and its value from 1 note');
  await dialog.getByRole('button', { name: 'Delete Property' }).click();
  await expect(row(page, 'lent')).toHaveCount(0);

  // The base shows the renamed column.
  await page.goto(`/notes/${noteIds[2]!}`);
  await expect(page.locator('[data-testid="base-column"][data-column="stage"]')).toBeVisible({
    timeout: 30_000,
  });
  // So does the base written in a note: its filter finds Piranesi by stage now.
  await page.goto(`/notes/${noteIds[3]!}`);
  await expect(page.getByTestId('base-embed-row')).toHaveText([/Piranesi/], { timeout: 30_000 });
  expect(errors).toEqual([]);
});

test('Properties is in the command palette', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await expect(page.getByTestId('open-palette').first()).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await expect(palette.getByRole('option').first()).toBeVisible();
  await page.keyboard.type('Properties');
  await palette.getByRole('option', { name: /^Properties/ }).click();
  await expect(page.getByTestId('properties-page')).toBeVisible({ timeout: 30_000 });
});

test('Undo puts back a rename and a delete, and a rename merges a note’s own value (B3, B4)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/properties');
  await expect(page.getByTestId('property-row')).toHaveCount(3, { timeout: 30_000 });
  // Its tab is named for it, never Not Found.
  await expect(page.getByRole('tab', { name: 'Properties', selected: true })).toBeVisible();

  // rating into lent: Dune has both (5 and true), a clash, so it keeps its lent and is counted.
  await row(page, 'rating').getByRole('button', { name: 'Rename rating…' }).click();
  await page.getByTestId('property-rename').fill('lent');
  await expect(page.getByTestId('property-rename-merges')).toHaveText(
    'lent exists already: renaming merges the two.',
  );
  await page.getByTestId('property-rename').press('Enter');
  const toast = page.getByTestId('property-done-toast');
  await expect(toast).toContainText(
    'Renamed rating to lent in 2 notes. 1 note already had a different lent, and kept it.',
  );
  await expect(row(page, 'rating')).toHaveCount(0);
  await expect(row(page, 'lent').getByTestId('property-notes')).toHaveText('2');
  await page.screenshot({ path: test.info().outputPath('rename-toast.png') });
  await toast.getByTestId('property-undo').click();
  await expect(page.getByTestId('property-undone-toast')).toContainText(
    'Undone: 2 notes are as they were.',
  );
  await expect(row(page, 'rating').getByTestId('property-notes')).toHaveText('2');
  await expect(row(page, 'lent').getByTestId('property-notes')).toHaveText('1');

  await row(page, 'lent').getByRole('button', { name: 'Delete lent…' }).click();
  await page
    .getByTestId('properties-delete-dialog')
    .getByRole('button', { name: 'Delete Property' })
    .click();
  await expect(row(page, 'lent')).toHaveCount(0);
  await page.getByTestId('property-done-toast').getByTestId('property-undo').click();
  await expect(row(page, 'lent').getByTestId('property-notes')).toHaveText('1');
  expect(errors).toEqual([]);
});
