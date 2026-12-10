/**
 * Guided New Base (PEN-274): New Base's steps from a folder's New → Base… and the notebook's ⋯
 * menu. Notes (the first run's Pick Folder tree, a tag, every note), Properties, Layout and Name
 * make the base as chosen; Skip and Make a Blank Base makes the blank one; the dialog keeps one
 * height on every step; and Settings → Note → Guided New Base off makes New Base go straight to
 * the blank base.
 */
import { expect, type Page, test } from './fixtures';
import { collectErrors } from './support/app';

/** Where the steps' screenshots go for a pull request's evidence, when set. */
const SHOTS = process.env['PENMOSS_EVIDENCE'];

test.use({
  seed: {
    folders: ['Reading', 'Reading/Fiction', 'Projects', 'Projects/Home', 'Projects/Work'],
    schema: {
      status: {
        type: 'select',
        options: [
          { value: 'To Read', colour: 'slate' },
          { value: 'Reading', colour: 'ochre' },
          { value: 'Finished', colour: 'moss' },
        ],
      },
    },
    notes: [
      {
        title: 'Dune',
        folder: 'Reading',
        markdown: 'A desert planet. #book',
        properties: { status: 'Reading', author: 'Frank Herbert', rating: 5, cover: 'dune.jpg' },
      },
      {
        title: 'Piranesi',
        folder: 'Reading',
        markdown: 'A house of statues. #book',
        properties: { status: 'Finished', author: 'Susanna Clarke', rating: 4 },
      },
      {
        title: 'Circe',
        folder: 'Reading/Fiction',
        markdown: 'A witch on an island. #book',
        properties: { status: 'To Read', author: 'Madeline Miller' },
      },
      { title: 'Garden Plan', folder: 'Projects/Home', properties: { due: '2027-03-01' } },
      { title: 'Roadmap', folder: 'Projects/Work', markdown: 'Next quarter. #plans' },
    ],
  },
});

const dialog = (page: Page) => page.getByTestId('new-base-dialog').getByRole('dialog');
const option = (page: Page, path: string) =>
  page.locator(`[data-testid="new-base-folder-option"][data-path="${path}"]`);
const folderRow = (page: Page, name: string) =>
  page
    .getByRole('tree', { name: 'Folders and notes' })
    .getByRole('treeitem', { name, exact: true });

/** The notebook row's ⋯ (shown on hover) → New Base…. */
async function moreNewBase(page: Page) {
  const row = page.locator('.sb-source > .sb-section-head').first();
  await row.hover();
  await row.getByTestId('notebook-more').click();
  await page.getByTestId('notebook-more-new-base').click();
}

async function open(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(folderRow(page, 'Reading')).toBeVisible({ timeout: 30_000 });
}

test('New → Base… asks for notes, properties, a layout and a name, and makes that base', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await open(page);

  await folderRow(page, 'Reading').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Base…' }).click();
  await expect(dialog(page)).toBeVisible();
  const height = (await dialog(page).boundingBox())!.height;

  // Notes: In a Folder, on the folder it came from, its subfolders' notes included.
  await expect(page.getByTestId('new-base-scope-folder')).toBeChecked();
  await expect(option(page, 'Reading').getByRole('radio')).toBeChecked();
  await expect(option(page, 'Reading')).toContainText('3 notes');
  await expect(option(page, 'Reading/Fiction')).toContainText('1 note');
  await expect(page.getByTestId('new-base-matches')).toContainText('3 notes match now');
  // The tree's filter keeps a match and the folders above it.
  if (SHOTS) await dialog(page).screenshot({ path: `${SHOTS}/new-base-1-notes.png` });
  await page.getByTestId('new-base-folder-filter').fill('work');
  await expect(page.getByTestId('new-base-folder-option')).toHaveCount(2);
  await page.getByTestId('new-base-folder-clear').click();

  // Properties: what those notes have, the most used first, each ticked.
  await page.getByTestId('new-base-next').click();
  const props = page.getByTestId('new-base-property');
  await expect(props).toHaveText([
    /author.*Text.*3 of 3 notes/,
    /status.*Select.*3 of 3 notes/,
    /rating.*Number.*2 of 3 notes/,
    /cover.*Text.*1 of 3 notes/,
  ]);
  await props.filter({ hasText: 'cover' }).getByRole('checkbox').uncheck();
  if (SHOTS) await dialog(page).screenshot({ path: `${SHOTS}/new-base-2-properties.png` });
  expect((await dialog(page).boundingBox())!.height).toBe(height);

  // Layout: a Board, lanes from status.
  await page.getByTestId('new-base-next').click();
  await page.getByTestId('new-base-layout-kanban').click();
  await expect(page.getByTestId('new-base-lanes')).toHaveValue('status');
  await expect(page.getByTestId('new-base-lanes').locator('option').first()).toHaveText(
    'status (To Read, Reading, Finished)',
  );
  if (SHOTS) await dialog(page).screenshot({ path: `${SHOTS}/new-base-3-layout.png` });
  expect((await dialog(page).boundingBox())!.height).toBe(height);

  // Name, and the summary; Goes In is where New Base was chosen.
  await page.getByTestId('new-base-next').click();
  await expect(page.getByTestId('new-base-name')).toHaveValue('Reading');
  const summary = page.getByTestId('new-base-summary');
  await expect(summary).toContainText('In Reading (3 notes)');
  await expect(summary).toContainText('Name, author, status, rating');
  await expect(summary).toContainText('Board, lanes from status');
  await expect(summary).toContainText('Goes In');
  // The suggested name is selected, so typing replaces it.
  await page.keyboard.type('Reading Board');
  await expect(page.getByTestId('new-base-name')).toHaveValue('Reading Board');
  if (SHOTS) await dialog(page).screenshot({ path: `${SHOTS}/new-base-4-name.png` });
  // A finished step can be gone back to.
  await page.getByTestId('new-base-step-1').click();
  await expect(option(page, 'Reading').getByRole('radio')).toBeChecked();
  for (let i = 0; i < 3; i++) await page.getByTestId('new-base-next').click();
  await page.getByTestId('new-base-make').click();

  await expect(dialog(page)).toBeHidden();
  await expect(page.getByTestId('base-page')).toHaveAttribute('aria-label', 'Reading Board');
  await expect(page.getByTestId('base-view-tab')).toHaveText(['Board']);
  await expect(page.getByTestId('base-lane')).toHaveText([
    /To Read.*Circe/s,
    /Reading.*Dune/s,
    /Finished.*Piranesi/s,
    /No status/,
  ]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/new-base-5-board.png` });
  expect(errors).toEqual([]);
});

test('from the notebook: Every Note or a tag, Cards with pictures, or a blank base', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await open(page);

  await moreNewBase(page);
  await expect(page.getByTestId('new-base-scope-every')).toBeChecked();
  await expect(page.getByTestId('new-base-matches')).toContainText('5 notes');

  // With a Tag: each tag, with its notes.
  await page.getByTestId('new-base-scope-tag').check();
  await expect(page.getByTestId('new-base-tag')).toHaveText([/#book.*3 notes/, /#plans.*1 note/]);
  await page.getByTestId('new-base-tag').first().click();
  await page.getByTestId('new-base-next').click();
  await page.getByTestId('new-base-next').click();
  await page.getByTestId('new-base-layout-cards').click();
  await expect(page.getByTestId('new-base-picture')).toHaveValue('p:cover');
  await page.getByTestId('new-base-next').click();
  await expect(page.getByTestId('new-base-name')).toHaveValue('Book');
  await expect(page.getByTestId('new-base-summary')).toContainText('With #book (3 notes)');
  await expect(page.getByTestId('new-base-summary')).toContainText('(Top Level)');
  await page.getByTestId('new-base-make').click();
  await expect(page.getByTestId('base-cards')).toBeVisible();
  await expect(page.getByTestId('base-gcard')).toHaveCount(3);

  // Skip and Make a Blank Base: New Base's one Table, at any step.
  await moreNewBase(page);
  await page.getByTestId('new-base-next').click();
  await page.getByTestId('new-base-blank').click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByTestId('base-view-tab')).toHaveText(['Table']);
  await expect(page.getByTestId('base-table')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Settings → Note → Guided New Base off: New Base makes the blank base at once', async ({
  page,
}) => {
  await open(page);
  await page.goto('/settings/note');
  const toggle = page.getByTestId('guided-new-base');
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/new-base-setting.png` });

  await page.goto('/');
  await folderRow(page, 'Reading').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Base', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Base', exact: true }).click();
  await expect(page.getByTestId('base-page')).toBeVisible();
  await expect(page.getByTestId('new-base-dialog')).toHaveCount(0);
  await expect(page.getByTestId('base-view-tab')).toHaveText(['Table']);
});

test('Escape closes New Base as soon as it opens, from a menu, with nothing made', async ({
  page,
}) => {
  await open(page);
  await folderRow(page, 'Reading').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Base…' }).click();
  await expect(dialog(page)).toBeVisible();
  // Opened from a menu that has gone, focus is in the dialog, so its keys reach it.
  await expect(dialog(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('new-base-dialog')).toHaveCount(0);
  await expect(page.getByTestId('base-page')).toHaveCount(0);
});
