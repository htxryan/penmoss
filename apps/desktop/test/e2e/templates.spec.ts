import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  body,
  gitNotebook,
  launch,
  go,
  mainBounds,
  NEW_NOTE,
  newNote,
  removeDataDirs,
  type Launched,
} from './support';

// PEN-363 and PEN-373 in the Mac app, on a git notebook: File holds New Note from Template…,
// Insert Template…, Extract to New Note… and Merge into Note…, and Go holds Open Random Note;
// each menu item acts on the note in front. The web suite (apps/web/test/e2e/templates.spec.ts)
// covers templates' placeholders, Templater's questions and Outgoing Links in detail.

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

/** A top-level menu's items, by id, with their labels. */
const menuItems = (app: ElectronApplication, top: string) =>
  app.evaluate(
    ({ Menu }, label) =>
      (Menu.getApplicationMenu()?.items ?? [])
        .find((item) => item.label === label)
        ?.submenu?.items.filter((item) => item.type !== 'separator')
        .map((item) => ({ id: item.id ?? '', label: item.label })) ?? [],
    top,
  );

const NEW_FOLDER = process.platform === 'darwin' ? 'Meta+Alt+Shift+KeyN' : 'Alt+Shift+KeyN';
const treeRow = (page: Page, name: string) =>
  page
    .getByRole('tree', { name: 'Folders and notes' })
    .getByRole('treeitem', { name, exact: true });

async function newFolder(page: Page, name: string) {
  await page.keyboard.press(NEW_FOLDER);
  const input = page.getByRole('textbox', { name: 'New folder name' });
  await expect(input).toBeFocused();
  await input.fill(name);
  await input.press('Enter');
  await expect(treeRow(page, name)).toBeVisible();
}

const shot = async (page: Page, name: string) =>
  test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' });

test('templates and Note Composer: the File and Go menu items act on the note in front', async () => {
  test.setTimeout(180_000);
  const launched = await launch();
  opened.push(launched);
  const { app, page } = launched;
  await mainBounds(app, { x: 0, y: 0, width: 1100, height: 760 });
  await gitNotebook(launched);

  await expect
    .poll(async () => (await menuItems(app, 'File')).map((item) => item.id))
    .toEqual(
      expect.arrayContaining([
        'note.newFromTemplate',
        'note.insertTemplate',
        'note.extract',
        'note.merge',
      ]),
    );
  const file = await menuItems(app, 'File');
  expect(file.find((item) => item.id === 'note.newFromTemplate')?.label).toBe(
    'New Note from Template…',
  );
  expect(file.find((item) => item.id === 'note.insertTemplate')?.label).toBe('Insert Template…');
  expect(file.find((item) => item.id === 'note.extract')?.label).toBe('Extract to New Note…');
  expect(file.find((item) => item.id === 'note.merge')?.label).toBe('Merge into Note…');
  const goMenu = await menuItems(app, 'Go');
  expect(goMenu.find((item) => item.id === 'note.random')?.label).toBe('Open Random Note');

  await newNote(page, 'Source', 'Intro line\n## Garden\nPlant tomatoes');
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');

  // Extract to New Note…: the caret's heading section goes to a new note, a link left behind.
  await body(page).getByText('Plant tomatoes').click();
  await chooseMenu(app, 'note.extract');
  const dialog = page.getByTestId('extract-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('extract-title')).toHaveValue('Garden');
  await dialog.getByTestId('extract-title').fill('Beds Extracted');
  await shot(page, 'extract-dialog');
  await dialog.getByTestId('extract-submit').click();
  await expect(page.getByTestId('extract-done')).toBeVisible();
  await expect(body(page).locator('a.pm-wikilink')).toHaveText(['Beds Extracted']);
  await expect(body(page)).not.toContainText('Plant tomatoes');

  // Merge into Note…: Source into the extracted note, at its end; that note opens with both.
  await chooseMenu(app, 'note.merge');
  await expect(page.getByTestId('merge-picker')).toBeVisible();
  await page.keyboard.type('Beds Extracted');
  await page.keyboard.press('Enter');
  const merge = page.getByTestId('merge-dialog');
  await expect(merge).toBeVisible();
  await shot(page, 'merge-dialog');
  await merge.getByTestId('merge-submit').click();
  await expect(page.getByTestId('merge-done')).toBeVisible();
  await expect(page.getByTestId('note-title')).toHaveValue('Beds Extracted');
  await expect(body(page)).toContainText('Plant tomatoes');
  await expect(body(page)).toContainText('Intro line');
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');

  // Open Random Note: another of the notebook's notes than the one open.
  await chooseMenu(app, 'note.random');
  await expect(page.getByTestId('note-title')).not.toHaveValue('Beds Extracted');
  await expect(page.getByTestId('note-title')).not.toHaveValue('');
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');

  // Insert Template… with no Templates folder: the picker offers Settings → Templates.
  await chooseMenu(app, 'note.insertTemplate');
  const picker = page.getByTestId('template-picker');
  await expect(picker).toBeVisible();
  await picker.getByTestId('template-choose-folder').click();
  await expect(page.getByTestId('templates-settings')).toBeVisible();
  await shot(page, 'templates-settings');

  // Folder Templates: Add Folder Template… in Settings → Templates, then New Note in that folder
  // starts from the template.
  await go(page, '/');
  await page.getByTestId('tree-root-drop').click();
  await newFolder(page, 'Mac Templates');
  await newNote(page, 'Weekly {{date}}', 'Wins this week');
  await page.getByTestId('tree-root-drop').click();
  await newFolder(page, 'Mac Work');
  await go(page, '/settings/templates');
  const settings = page.getByTestId('templates-settings');
  await settings.getByTestId('templates-folder-choose').click();
  await page.keyboard.type('Mac Templates');
  await page.keyboard.press('Enter');
  await expect(settings.getByTestId('templates-folder-setting')).toContainText('Mac Templates');
  const table = settings.getByTestId('folder-templates');
  await table.getByTestId('folder-template-add').click();
  await page.keyboard.type('Mac Work');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Template for “Mac Work”' })).toBeVisible();
  await page.keyboard.type('weekly');
  await page.keyboard.press('Enter');
  await expect(table.getByTestId('folder-template')).toContainText('Starts from “Weekly {{date}}”');
  await shot(page, 'folder-templates');
  await go(page, '/');
  await treeRow(page, 'Mac Work').click();
  await page.keyboard.press(NEW_NOTE);
  await expect(page.getByTestId('note-title')).toHaveValue(/^Weekly \d{4}-\d{2}-\d{2}$/);
  await expect(body(page)).toContainText('Wins this week');
  await shot(page, 'folder-template-note');
});
