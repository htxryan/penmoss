import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  body,
  gitNotebook,
  launch,
  mainBounds,
  newNote,
  removeDataDirs,
  type Launched,
} from './support';

// PEN-360, PEN-361, PEN-364 in the Mac app: Find and Replace sits in Edit's find group and
// Fold, Unfold, Fold All and Unfold All in View, each with its keys, and the menu items act on the
// note in front as the keys do. A table shows its grips and toolbar. The web suite
// (apps/web/test/e2e/find.spec.ts, folding.spec.ts, tables.spec.ts) covers the details.

const mac = process.platform === 'darwin';
const FIND = mac ? 'Meta+KeyF' : 'Control+KeyF';
const opened: Launched[] = [];

test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
});
test.afterAll(() => removeDataDirs());

/** Chooses a menu item, as a click on it would. */
const chooseMenu = (app: ElectronApplication, id: string) =>
  app.evaluate(({ Menu }, itemId) => {
    (Menu.getApplicationMenu()?.getMenuItemById(itemId) as unknown as { click(): void }).click();
  }, id);

/** A top-level menu's items, by id, with their labels and keys. */
const menuItems = (app: ElectronApplication, top: string) =>
  app.evaluate(
    ({ Menu }, label) =>
      (Menu.getApplicationMenu()?.items ?? [])
        .find((item) => item.label === label)
        ?.submenu?.items.filter((item) => item.type !== 'separator')
        .map((item) => ({
          id: item.id ?? '',
          label: item.label,
          accelerator: String(item.accelerator ?? ''),
        })) ?? [],
    top,
  );

const shot = async (page: Page, name: string) =>
  test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' });

test('find, folding and tables: the Edit and View menu items with their keys act on the note', async () => {
  const launched = await launch();
  opened.push(launched);
  const { app, page } = launched;
  await mainBounds(app, { x: 0, y: 0, width: 1100, height: 760 });
  await gitNotebook(launched);

  // The menus: Edit's find group ends with Search Notes; View holds the fold commands.
  await expect
    .poll(async () => (await menuItems(app, 'Edit')).map((item) => item.id))
    .toEqual(
      expect.arrayContaining([
        'note.find',
        'note.findReplace',
        'note.findNext',
        'note.findPrevious',
        'app.search',
      ]),
    );
  const edit = await menuItems(app, 'Edit');
  const find = edit.find((item) => item.id === 'note.find');
  expect(find?.label).toBe('Find in Note');
  expect(find?.accelerator).toBe('CommandOrControl+F');
  expect(edit.find((item) => item.id === 'note.findReplace')?.label).toBe('Find and Replace');
  // ⇧⌘G is Find Previous on a Mac, as every Mac app has it (Graph moved to ⌥⌘G); Shift+F3 elsewhere.
  expect(edit.find((item) => item.id === 'note.findPrevious')?.accelerator).toBe(
    mac ? 'CommandOrControl+Shift+G' : 'Shift+F3',
  );
  const view = await menuItems(app, 'View');
  expect(view.map((item) => item.label)).toEqual(
    expect.arrayContaining(['Fold', 'Unfold', 'Fold All', 'Unfold All']),
  );

  await newNote(page, 'Garden', 'Plan');
  const editor = body(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('## Beds');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Plant the tomato in May; tomato soup later.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('## Pots');
  await page.keyboard.press('Enter');
  await page.keyboard.type('A tomato on the step.');

  // ⌘F opens the bar; Find and Replace from the menu shows Replace, and Replace All acts.
  await page.keyboard.press(FIND);
  await expect(page.getByTestId('find-bar')).toBeVisible();
  await page.getByTestId('find-query').fill('tomato');
  await expect(page.getByTestId('find-count')).toHaveText(/of 3$/);
  await chooseMenu(app, 'note.findReplace');
  await expect(page.getByTestId('find-replacement')).toBeFocused();
  await page.getByTestId('find-replacement').fill('pepper');
  await shot(page, 'find-and-replace');
  await page.getByTestId('find-replace-all').click();
  const confirm = page.getByTestId('find-replace-all-confirm');
  await expect(confirm.getByRole('heading')).toHaveText('Replace All 3 Matches?');
  await shot(page, 'replace-all-confirm');
  await confirm.getByRole('button', { name: 'Replace All' }).click();
  await expect(page.getByTestId('find-count')).toHaveText('No Matches');
  await expect(editor).toContainText('A pepper on the step.');
  await expect(page.getByTestId('find-replacement')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('find-bar')).toBeHidden();

  // View → Fold All folds both sections; Unfold All shows them again.
  await chooseMenu(app, 'editor.foldAll');
  await expect(editor.getByText('A pepper on the step.')).toBeHidden();
  await expect(editor.locator('h2', { hasText: 'Pots' })).toBeVisible();
  await shot(page, 'fold-all');
  await chooseMenu(app, 'editor.unfoldAll');
  await expect(editor.getByText('A pepper on the step.')).toBeVisible();

  // A table: Enter goes down the column; its grips and toolbar show.
  await editor.getByText('A pepper on the step.').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('| Bed | Crop |');
  await page.keyboard.press('Enter');
  for (const bed of ['North', 'South']) {
    await page.keyboard.type(bed);
    await page.keyboard.press('Enter');
  }
  const table = editor.locator('.pm-table');
  await expect(table.locator('tr td:first-child')).toHaveText(['North', 'South', '']);
  await expect(table.locator('.pm-table-grip-row')).toHaveCount(3);
  await expect(table.locator('.pm-table-grip-column')).toHaveCount(2);
  await table.locator('tr').nth(1).locator('td').nth(1).click();
  await expect(page.getByRole('button', { name: 'Move Row Down' })).toBeEnabled();
  await page.getByRole('button', { name: 'Move Row Down' }).click();
  await expect(table.locator('tr td:first-child')).toHaveText(['South', 'North', '']);
  await shot(page, 'table');
});
