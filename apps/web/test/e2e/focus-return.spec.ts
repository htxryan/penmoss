import { expect, seeded, test, type Page } from './fixtures';
import { FIND, LINE_END, NEW_FOLDER } from './keys';
import { collectErrors } from './support/app';

// Closing what opened over a note puts the caret back in it, and a part that can't load leaves the
// rest of the window usable.

test.use({
  seed: {
    notes: [
      {
        title: 'Garden Plan',
        markdown: 'Every other day.\n\n## Watering\n\nEarly, before the sun.',
      },
      { title: 'Garden Dashboard', markdown: 'Beds at a glance.' },
      { title: 'Gardening Diary', markdown: 'Rain again.' },
    ],
  },
});

const body = (page: Page) => page.getByTestId('note-body').locator('.ProseMirror');

async function openPlan(page: Page) {
  await page.goto('/');
  await page
    .getByRole('tree', { name: 'Folders and notes' })
    .getByRole('treeitem', { name: 'Garden Plan', exact: true })
    .click();
  await body(page).getByText('Every other day.').click();
  await expect(body(page)).toBeFocused();
}

async function runCommand(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox').fill(name);
  await palette.getByRole('option').filter({ hasText: name }).first().click();
}

test('Escape goes back to the note from New Folder, Workspaces, Extract and the link form', async ({
  page,
  notebook,
}) => {
  seeded(notebook);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openPlan(page);

  await page.keyboard.press(NEW_FOLDER);
  await expect(page.getByRole('textbox', { name: 'New folder name' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(body(page)).toBeFocused();

  await runCommand(page, 'Workspaces');
  await expect(page.getByTestId('workspaces-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('workspaces-dialog')).toHaveCount(0);
  await expect(body(page)).toBeFocused();

  await body(page).getByText('Early, before the sun.').click();
  await runCommand(page, 'Extract to New Note');
  await expect(page.getByTestId('extract-title')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('extract-dialog')).toHaveCount(0);
  await expect(body(page)).toBeFocused();

  // With words selected, the same keys as the palette's open the link form.
  await page.keyboard.press(LINE_END);
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('ControlOrMeta+KeyK');
  await expect(page.getByRole('textbox', { name: 'Link address' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(body(page)).toBeFocused();
});

test('turning the selection into code from the toolbar puts the caret back, with no error', async ({
  page,
  notebook,
}) => {
  seeded(notebook);
  const errors = collectErrors(page);
  await openPlan(page);
  await page.keyboard.press(LINE_END);
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(page.getByRole('toolbar', { name: 'Format selection' })).toBeVisible();
  // The toolbar goes, as code has none, while the focus is still in its menu.
  await page.keyboard.press('Alt+F10');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await page.getByRole('menuitemradio', { name: 'Code Block' }).press('Enter');
  await expect(body(page).locator('pre')).toHaveCount(1);
  await expect(page.getByRole('toolbar', { name: 'Format selection' })).toHaveCount(0);
  await expect(body(page)).toBeFocused();
  expect(errors).toEqual([]);
});

test('typing right after the Find keys goes to the query, never the note', async ({
  page,
  notebook,
}) => {
  seeded(notebook);
  await openPlan(page);
  const before = await body(page).innerText();
  await page.keyboard.press(FIND);
  // No wait between them, as fast hands do it.
  await page.keyboard.type('sun');
  await expect(page.getByTestId('find-query')).toHaveValue('sun');
  expect(await body(page).innerText()).toBe(before);
});

test('back from the Markdown source, the note has the caret', async ({ page, notebook }) => {
  seeded(notebook);
  await openPlan(page);
  await page.keyboard.press('ControlOrMeta+Shift+KeyM');
  await page.getByTestId('note-markdown-body').click();
  await page.keyboard.press('ControlOrMeta+Shift+KeyM');
  await expect(body(page)).toBeVisible();
  await expect(body(page)).toBeFocused();
});

test('typing after [[ links the best match, not the row an earlier letter was on', async ({
  page,
  notebook,
}) => {
  seeded(notebook);
  await openPlan(page);
  await page.keyboard.press(LINE_END);
  await page.keyboard.type(' See [[Garden Da');
  const menu = page.getByTestId('link-menu');
  await expect(menu.getByRole('option').first()).toContainText('Garden Dashboard');
  await expect(menu.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(body(page).getByRole('link', { name: 'Garden Dashboard' })).toBeVisible();
});

test('a graph that can’t load says so in its place, and loads on Try Again', async ({
  page,
  notebook,
}) => {
  seeded(notebook);
  const errors = collectErrors(page, /NoteGraph|dynamically imported module|ERR_FAILED|graph/i);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openPlan(page);
  const code = /\/(NoteGraph|graph)[^/]*\.(tsx|js)/;
  await page.route(code, (route) => route.abort());
  await page.getByRole('tab', { name: 'Local Graph' }).click();
  const problem = page.getByTestId('part-problem');
  await expect(problem).toContainText('Couldn’t Load the Graph');
  await expect(body(page)).toBeVisible();

  await page.unroute(code);
  await page.getByTestId('part-retry').click();
  await expect(problem).toHaveCount(0);
  await expect(page.getByTestId('note-graph')).toBeVisible({ timeout: 15_000 });
  expect(errors.filter((each) => !/import/i.test(each))).toEqual([]);
});
