import { expect, test, type ElectronApplication } from '@playwright/test';
import { gitNotebook, launch, type Launched, mainBounds, newNote, removeDataDirs } from './support';

// T42 (#104 items 1–9) in the Mac app: what differs from the browser. The page's own context
// menu opens on a right-click (Electron shows no native one), the menus list Settings → Display
// and Sync, and Sync stopped leads to Settings → Sync. The web suite covers the rest.

const RUN = `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const opened: Launched[] = [];

test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
});
test.afterAll(() => removeDataDirs());

async function start(): Promise<Launched> {
  const launched = await launch();
  opened.push(launched);
  await mainBounds(launched.app, { x: 0, y: 0, width: 1280, height: 900 });
  return launched;
}

/** Chooses a menu item, as a click on it would. */
const chooseMenu = (app: ElectronApplication, id: string) =>
  app.evaluate(({ Menu }, itemId) => {
    (Menu.getApplicationMenu()?.getMenuItemById(itemId) as unknown as { click(): void }).click();
  }, id);

/** The ids of a menu's items. */
const menuIds = (app: ElectronApplication, label: string) =>
  app.evaluate(({ Menu }, name) => {
    const menu = Menu.getApplicationMenu()?.items.find((item) => item.label === name);
    return menu?.submenu?.items.map((item) => item.id).filter(Boolean) ?? [];
  }, label);

/** Records the labels of each native menu asked for, and shows none: it would hold the test. */
const recordPopups = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) => {
    const shown: string[][] = [];
    (globalThis as unknown as { popups: string[][] }).popups = shown;
    Reflect.set(Menu.prototype, 'popup', function (this: Electron.Menu) {
      shown.push(this.items.map((item) => item.label).filter(Boolean));
    });
  });
const popups = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as unknown as { popups: string[][] }).popups);

test('a right-click opens the page’s own menu; the note’s ⋯ menu; Display settings', async () => {
  const launched = await start();
  const { app, page } = launched;
  await gitNotebook(launched);
  // No native menu pops up over the page's own.
  await recordPopups(app);
  await newNote(page, `Mac ctx one ${RUN}`, 'One.');
  await newNote(page, `Mac ctx two ${RUN}`, 'Two.');
  const tree = page.getByRole('tree', { name: 'Folders and notes' });
  const one = tree.getByRole('treeitem', { name: `Mac ctx one ${RUN}`, exact: true });
  const two = tree.getByRole('treeitem', { name: `Mac ctx two ${RUN}`, exact: true });
  await one.click();
  // Two notes picked with Shift-click: ⌘-click on one row opens a tab (A1570), and ⌘ (Ctrl off a
  // Mac, where Ctrl-click is a right-click) adds or takes out one only once several are picked.
  await two.click({ modifiers: ['Shift'] });
  await expect(one).toHaveAttribute('aria-selected', 'true');
  await expect(two).toHaveAttribute('aria-selected', 'true');
  await two.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: '2 notes' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Move 2 notes…' })).toBeFocused();
  // Add Tag… and Remove Tag… come next (PEN-312), Move to Trash last.
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Add Tag…' })).toBeFocused();
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: 'Move 2 notes to Trash' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await page.waitForTimeout(200);
  expect(await popups(app)).toEqual([]);

  // The note's actions in one ⋯ menu.
  await page.getByTestId('note-menu').click();
  await expect(page.getByRole('menu', { name: 'Note Actions' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Settings → Display from the View menu. Settings → Sync went with the server (T59, A1035).
  expect(await menuIds(app, 'View')).toContain('app.display');
  expect(await menuIds(app, 'File')).not.toContain('app.sync');
  await chooseMenu(app, 'app.display');
  await expect(page.getByTestId('display-settings')).toBeVisible();
});

// A2049, A2050: text has macOS's own right-click menu, and Undo is the field's.
test('text has a menu of its own on a right-click, a note Insert Block, and a title its Undo', async () => {
  const launched = await start();
  const { app, page } = launched;
  await gitNotebook(launched);
  await recordPopups(app);
  await newNote(page, `Text ${RUN}`, 'Beds and paths');
  const edit = ['Cut', 'Copy', 'Paste', 'Paste and Match Style', 'Select All'];

  // The title: Cut, Copy and Paste.
  const title = page.getByTestId('note-title');
  await title.click({ button: 'right' });
  await expect.poll(async () => (await popups(app)).length).toBe(1);
  expect((await popups(app))[0]).toEqual(expect.arrayContaining(edit));

  // The note with nothing selected: Insert Block, once main has said the word is spelled right.
  const line = page.locator('.ProseMirror p', { hasText: 'Beds and paths' });
  await line.click();
  await line.click({ button: 'right' });
  await expect(page.getByTestId('slash-menu')).toBeVisible();
  expect(await popups(app)).toHaveLength(1);
  // Again: the text's menu.
  await line.click({ button: 'right' });
  await expect.poll(async () => (await popups(app)).length).toBe(2);
  await expect(page.getByTestId('slash-menu')).toHaveCount(0);

  // Edit → Undo with the title focused takes back the title's typing, never the note's.
  await title.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' again');
  await expect(title).toHaveValue(`Text ${RUN} again`);
  await chooseMenu(app, 'editor.undo');
  await expect(title).toHaveValue(`Text ${RUN}`);
  await chooseMenu(app, 'editor.redo');
  await expect(title).toHaveValue(`Text ${RUN} again`);
  await expect(line).toBeVisible();
});
