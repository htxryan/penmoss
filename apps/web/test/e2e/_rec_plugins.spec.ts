// Temporary recording for the manual testing guide (not committed): Plugin API 2's first-party plugins.
import { addDays, todayIn } from '@penmoss/core/periodic';
import { expect, seeded, test, type Locator, type Page } from './fixtures';
import { caption, stepper } from './_rec';
import { SEED } from './_rec_seed';
import { setPlugin } from './support/app';

test.use({ actionTimeout: 10_000, viewport: { width: 1440, height: 900 }, video: { mode: 'on', size: { width: 1440, height: 900 } }, seed: SEED });

const idOf = (ids: readonly string[], title: string) => ids[SEED.notes.findIndex((n) => n.title === title)]!;
const editor = (page: Page) => page.getByTestId('note-body').locator('.ProseMirror');
const today = () => todayIn('America/Chicago');
const column = (table: Locator, index: number) => table.locator('tr').locator(`td:nth-child(${index}), th:nth-child(${index})`);

async function palette(page: Page, title: string) {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const dialog = page.getByRole('dialog', { name: 'Command Palette' });
  if (!(await dialog.isVisible({ timeout: 1500 }).catch(() => false))) {
    // ⌘K over selected text is Add Link: close it and use the sidebar's Commands button.
    await page.keyboard.press('Escape');
    await page.getByTestId('open-palette').first().click();
  }
  await dialog.getByRole('combobox').fill(title);
  await expect(dialog.getByRole('option').first()).toContainText(title);
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
}

async function caretIn(page: Page, text: string) {
  await editor(page).getByText(text, { exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const dom = document.querySelector<Element & { editor?: { state: { selection: { $from: { parent: Node } } } } }>(
          '[data-testid="note-body"] .ProseMirror',
        );
        return dom?.editor?.state.selection.$from.parent.textContent ?? null;
      }),
    )
    .toBe(text);
}

test('record: Plugins', async ({ page, notebook }) => {
  test.setTimeout(900_000);
  const nb = seeded(notebook);
  const step = stepper(page, 'plugins', 'B');
  const open = async (title: string) => {
    await page.goto(`/notes/${idOf(nb.noteIds, title)}`);
    await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    await page.waitForTimeout(600);
  };
  await page.goto('/settings/plugins');
  await caption(page, 'Plugin API 2: Dates, Icons, Advanced Tables, Outliner (PEN-359, 367, 371, 364, 361) · Browser');
  await page.waitForTimeout(2000);

  await step('g1', 'A new notebook starts with every plugin off', async () => {
    const switches = page.getByTestId('plugin-switch');
    await expect(switches.first()).toBeVisible({ timeout: 30_000 });
    const on: string[] = [];
    for (const row of await page.locator('[data-testid^="plugin-row-"]').all()) {
      const sw = row.getByTestId('plugin-switch');
      if ((await sw.count()) && (await sw.first().isChecked())) on.push(((await row.getAttribute('data-testid')) ?? '?').replace('plugin-row-app.penmoss.', ''));
    }
    await caption(page, `G1 · ${await switches.count()} plugins; on: ${on.length ? on.join(', ') : 'none'}`);
    await page.waitForTimeout(2500);
    if (on.length) throw new Error(`these start on: ${on.join(', ')}`);
  });
  for (const id of ['app.penmoss.dates', 'app.penmoss.icons', 'app.penmoss.tables', 'app.penmoss.outliner', 'app.penmoss.pages']) {
    await setPlugin(page, id, true);
  }
  await step('g3', 'A plugin’s settings sit under it in Settings → Plugins', async () => {
    const setting = page.getByTestId('plugin-setting-app.penmoss.dates-format');
    await setting.scrollIntoViewIfNeeded();
    await expect(setting).toBeVisible();
    await page.waitForTimeout(1500);
  });
  await step('g2', 'A Page can go full screen', async () => {
    await page.goto(`/notes/${idOf(nb.noteIds, 'Garden Dashboard')}`);
    const find = async () => {
      for (const f of page.frames()) if (await f.locator('#fs').count().catch(() => 0)) return f;
      return null;
    };
    await expect.poll(find, { timeout: 30_000 }).not.toBeNull();
    const frame = (await find())!;
    await frame.locator('#fs').click();
    await expect.poll(() => frame.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
    await page.waitForTimeout(1500);
    await frame.evaluate(() => document.exitFullscreen());
  });
  await step('g4', 'Dates: @tom and @next fri offer the day and insert a link to its note', async () => {
    await open('Errands');
    await editor(page).click();
    await page.keyboard.press('Meta+ArrowDown');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Call the dentist @tom');
    const menu = page.getByTestId('plugin-suggest-menu');
    await expect(menu.getByRole('option').first()).toContainText('Tomorrow');
    await page.waitForTimeout(1200);
    await page.keyboard.press('Enter');
    await expect(editor(page).locator('a.pm-wikilink', { hasText: addDays(today(), 1).toString() })).toBeVisible();
    await page.keyboard.type(' then @next fri');
    await expect(menu.getByRole('option').first()).toContainText('Friday');
    await page.waitForTimeout(1200);
    await page.keyboard.press('Enter');
    await page.keyboard.type(' or @t');
    await expect(menu.getByRole('option')).toContainText(['Today', 'Yesterday', 'Tomorrow'].slice(0, 1));
    await page.waitForTimeout(1500);
    await page.keyboard.press('Escape');
  });
  await step('g5', 'Dates: no list inside an email address like a@b.com', async () => {
    await page.keyboard.type(' mail name@example.com');
    await page.waitForTimeout(900);
    await expect(page.getByTestId('plugin-suggest-menu')).toBeHidden();
  });
  await step('g6', 'Dates: Convert Selection to Date, Insert Today’s Date, Insert Current Time, Insert Dates As', async () => {
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('next monday');
    for (let i = 0; i < 'next monday'.length; i++) await page.keyboard.press('Shift+ArrowLeft');
    // With text selected, ⌘K is Add Link, so the palette opens from the sidebar's button.
    await page.getByTestId('open-palette').first().click();
    const dialog = page.getByRole('dialog', { name: 'Command Palette' });
    await dialog.getByRole('combobox').fill('Convert Selection to Date');
    await page.waitForTimeout(700);
    await page.keyboard.press('Enter');
    await expect(editor(page).locator('a.pm-wikilink').last()).not.toHaveText('next monday');
    await page.keyboard.press('End');
    await page.keyboard.type(' ');
    await palette(page, 'Insert Today’s Date');
    await page.keyboard.type(' at ');
    await palette(page, 'Insert Current Time');
    await expect(editor(page)).toContainText(/\d{1,2}:\d{2}/);
    await page.waitForTimeout(1000);
    await page.goto('/settings/plugins');
    const setting = page.getByTestId('plugin-setting-app.penmoss.dates-format');
    await setting.scrollIntoViewIfNeeded();
    await setting.getByRole('combobox').selectOption('iso');
    await page.waitForTimeout(1500);
  });
  await step('g7', 'Clicking a day link with no note yet makes that day’s journal note', async () => {
    await open('Errands');
    const tomorrow = addDays(today(), 1).toString();
    await editor(page).locator('a.pm-wikilink', { hasText: tomorrow }).click();
    await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true', { timeout: 15_000 });
    await expect(page.getByTestId('note-title')).not.toHaveValue('Errands');
  }, 2000);
  await step('g8', 'Icons: Set Icon… with a colour on a note, a folder and a tag; Change and Remove', async () => {
    await page.goto('/');
    const tree = page.getByRole('tree', { name: 'Folders and notes' });
    const note = tree.getByRole('treeitem', { name: 'Errands', exact: true });
    await note.click({ button: 'right' });
    await page.getByTestId('note-menu-set-icon').click();
    const picker = page.getByTestId('item-icon-picker');
    await picker.getByTestId('item-icon-colour-picker').click();
    await page.getByTestId('item-icon-colour-picker-picker').getByRole('radio', { name: 'Red' }).click();
    await page.waitForTimeout(600);
    await picker.getByTestId('item-icon-picker-search').fill('rocket');
    await page.waitForTimeout(600);
    await picker.locator('[data-value="lucide:rocket"]').click();
    await expect(note.locator('svg[data-lucide="rocket"]')).toBeVisible();
    await page.waitForTimeout(900);
    const folder = tree.getByRole('treeitem', { name: 'Work', exact: true });
    await folder.click({ button: 'right' });
    await page.getByTestId('folder-menu-set-icon').click();
    await picker.getByTestId('item-icon-picker-search').fill('star');
    await picker.locator('[data-value="lucide:star"]').click();
    await expect(folder.locator('svg[data-lucide="star"]')).toBeVisible();
    await page.waitForTimeout(900);
    await page.goto('/tags');
    await page.getByTestId('tag-more-book').click();
    await page.getByTestId('tag-menu-set-icon').click();
    await picker.getByTestId('item-icon-picker-search').fill('book');
    await page.waitForTimeout(600);
    await picker.locator('[data-value^="lucide:book"]').first().click();
    await expect(page.locator('main, body').locator('svg[data-lucide^="book"]').first()).toBeVisible();
    await page.waitForTimeout(1200);
    await page.goto('/');
    await folder.click({ button: 'right' });
    await expect(page.getByTestId('folder-menu-set-icon')).toHaveText('Change Icon…');
    await page.waitForTimeout(900);
    await page.getByTestId('folder-menu-remove-icon').click();
    await expect(folder.locator('svg[data-lucide]')).toHaveCount(0);
  });
  await step('g9', 'Icons show in the tree, the tabs and lists', async () => {
    await page.getByRole('tree', { name: 'Folders and notes' }).getByRole('treeitem', { name: 'Errands', exact: true }).click();
    await expect(page.getByTestId('tab-strip').locator('svg[data-lucide="rocket"]').first()).toBeVisible();
    await page.waitForTimeout(1500);
  });
  await step('g10', 'Advanced Tables: Sort Column Ascending and Descending; Evaluate Formulas from the TBLFM line', async () => {
    await open('Stock Table');
    const table = editor(page).locator('table');
    await table.getByText('9', { exact: true }).click();
    await palette(page, 'Sort Column Descending');
    await expect(column(table, 2)).toHaveText(['Qty', '9', '5', '3']);
    await page.waitForTimeout(1200);
    await palette(page, 'Sort Column Ascending');
    await expect(column(table, 2)).toHaveText(['Qty', '3', '5', '9']);
    await page.waitForTimeout(1200);
    // The seed's formula fills a 4th column: add it from the table bar, then evaluate.
    await table.getByText('Price', { exact: true }).click();
    await page.getByRole('button', { name: 'Add Column Right' }).click();
    await page.waitForTimeout(1200);
    await table.getByText('Beans', { exact: true }).click();
    await palette(page, 'Evaluate Formulas');
    await expect(column(table, 4)).toHaveText(['', '6', '20', '9']);
    await expect(editor(page)).toContainText('TBLFM');
  }, 2000);
  await step('g12', 'Outliner: Move Item Up and Down (⌘⇧↑/↓) carries the children', async () => {
    await open('Outline');
    const items = editor(page).locator('li > p');
    await caretIn(page, 'Gamma');
    await page.keyboard.press('ControlOrMeta+Shift+ArrowUp');
    await expect(items).toHaveText(['Alpha', 'Gamma', 'Gamma child', 'Beta', 'Beta child', 'Beta second']);
    await page.waitForTimeout(1200);
    await page.keyboard.press('ControlOrMeta+Shift+ArrowDown');
    await expect(items).toHaveText(['Alpha', 'Beta', 'Beta child', 'Beta second', 'Gamma', 'Gamma child']);
  });
  await step('g13', 'Outliner: Zoom In (⌘.) and Zoom Out (⌘⇧.), with a Whole Note crumb', async () => {
    await caretIn(page, 'Beta');
    await page.keyboard.press('ControlOrMeta+Period');
    const crumb = page.getByTestId('zoom-crumb');
    await expect(crumb).toContainText('Beta');
    await expect(editor(page).getByText('Alpha', { exact: true })).toBeHidden();
    await page.waitForTimeout(1500);
    await page.keyboard.press('ControlOrMeta+Shift+Period');
    await expect(crumb).toBeHidden();
    await caretIn(page, 'Beta');
    await page.keyboard.press('ControlOrMeta+Period');
    await page.waitForTimeout(1000);
    await crumb.getByRole('button', { name: 'Whole Note' }).click();
    await expect(crumb).toBeHidden();
  }, 2000);
  await caption(page, 'End of Plugins · Browser');
  await page.waitForTimeout(1500);
});
