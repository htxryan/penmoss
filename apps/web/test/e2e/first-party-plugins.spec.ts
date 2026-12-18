/**
 * The features Obsidian gets from community plugins, shipped as Penmoss's own plugins on Plugin
 * API 2 (PEN-367, PEN-371, PEN-364, PEN-361): Natural Language Dates' `@` suggestions, actions
 * and setting; Icons on the tree, its menus and the tabs; Advanced Tables' sort and formulas;
 * Outliner's Move Item Up and Zoom In. Each runs in its plugin's sandboxed service frame.
 */
import { addDays, todayIn } from '@penmoss/core/periodic';
import { expect, test, type Locator, type Page } from './fixtures';
import { body, collectErrors, newNote, setPlugin } from './support/app';

const TABLE = [
  '| Item | Qty |',
  '| --- | --- |',
  '| Pears | 4 |',
  '| Apples | 12 |',
  '| Figs | 7 |',
  '',
].join('\n');

const TOTALS = [
  '| Item | Qty |',
  '| --- | --- |',
  '| Pears | 4 |',
  '| Apples | 12 |',
  '| Total | |',
  '',
  '<!-- TBLFM: @>$2=sum(@I..@-1) -->',
  '',
].join('\n');

const OUTLINE = ['- Alpha', '  - Alpha one', '- Beta', '  - Beta one', '- Gamma', ''].join('\n');

test.use({
  seed: {
    folders: ['Plans'],
    notes: [
      { title: 'Harvest', markdown: TABLE },
      { title: 'Totals', markdown: TOTALS },
      { title: 'Outline', markdown: OUTLINE },
      { title: 'Roadmap', folder: 'Plans', markdown: 'Where we go next.\n' },
    ],
  },
});

/** The notebook's day, as the app tells the plugin (the e2e notebook keeps the default zone). */
const today = () => todayIn('America/Chicago');

async function palette(page: Page, title: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const dialog = page.getByRole('dialog', { name: 'Command Palette' });
  await dialog.getByRole('combobox').fill(title);
  await expect(dialog.getByRole('option').first()).toContainText(title);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
}

/**
 * Puts the caret in the line that says `text`, and waits until the editor has it there too: a
 * shortcut is the app's before it is the editor's, so it acts on the editor's caret.
 */
async function caretIn(page: Page, text: string): Promise<void> {
  await body(page).getByText(text, { exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const dom = document.querySelector<
          Element & { editor?: { state: { selection: { $from: { parent: Node } } } } }
        >('[data-testid="note-body"] .ProseMirror');
        return dom?.editor?.state.selection.$from.parent.textContent ?? null;
      }),
    )
    .toBe(text);
}

async function openNote(page: Page, title: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('treeitem', { name: title }).click();
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
}

const column = (table: Locator, index: number) =>
  table.locator('tr').locator(`td:nth-child(${index}), th:nth-child(${index})`);

test('Natural Language Dates: @ suggests days, inserts the setting’s form, and never in an email (PEN-367)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page, /WebSocket|net::/);
  // Off until turned on, as every plugin.
  await setPlugin(page, 'app.penmoss.dates', true);
  await page.goto('/');
  await newNote(page, 'Errands', 'Call the dentist @tom');
  const menu = page.getByTestId('plugin-suggest-menu');
  await expect(menu.getByRole('option').first()).toContainText('Tomorrow');
  await page.keyboard.press('Enter');
  const tomorrow = addDays(today(), 1).toString();
  await expect(body(page).locator('a.pm-wikilink')).toHaveText([tomorrow]);
  await expect(menu).toBeHidden();

  // An address is never a trigger: no list, the text stays as typed.
  await page.keyboard.type(' or mail name@example.com');
  await expect(menu).toBeHidden();
  await expect(body(page)).toContainText('name@example.com');

  // Next Friday, as text: the second option is the ISO date.
  await page.keyboard.type(' @next fri');
  await expect(menu.getByRole('option').nth(1)).toContainText('Next Friday, as Text');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(body(page)).toContainText(/\d{4}-\d{2}-\d{2}\s*$/);

  // Insert Dates As: ISO Date, the notebook's own setting.
  await page.goto('/settings/plugins');
  const setting = page.getByTestId('plugin-setting-app.penmoss.dates-format');
  await expect(setting).toBeVisible();
  await setting.getByRole('combobox').selectOption('iso');
  // Back to the note, which Settings keeps a link to.
  await page.locator('header').getByRole('link', { name: 'Notes' }).click();
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await expect(body(page)).toContainText('Call the dentist');
  await body(page).click();
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  await page.keyboard.type(' and @today');
  await expect(menu.getByRole('option').first()).toContainText('Today');
  await page.keyboard.press('Enter');
  await expect(body(page)).toContainText(`and ${today().toString()}`);

  // The palette's Insert Today's Date, at the caret.
  await palette(page, 'Insert Today’s Date');
  await expect(body(page)).toContainText(`${today().toString()} ${today().toString()}`);
  expect(errors).toEqual([]);
});

test('Advanced Tables: sort by the caret’s column, and fill formulas from the TBLFM line (PEN-364)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page, /WebSocket|net::/);
  await setPlugin(page, 'app.penmoss.tables', true);
  await openNote(page, 'Harvest');
  const table = body(page).locator('table');
  await table.getByText('12', { exact: true }).click();
  await palette(page, 'Sort Column Descending');
  await expect(column(table, 1)).toHaveText(['Item', 'Apples', 'Figs', 'Pears']);
  await palette(page, 'Sort Column Ascending');
  await expect(column(table, 2)).toHaveText(['Qty', '4', '7', '12']);
  // One undo step puts the order back.
  await page.keyboard.press('ControlOrMeta+KeyZ');
  await expect(column(table, 2)).toHaveText(['Qty', '12', '7', '4']);

  await openNote(page, 'Totals');
  const totals = body(page).locator('table');
  await totals.getByText('Pears', { exact: true }).click();
  await palette(page, 'Evaluate Formulas');
  await expect(column(totals, 2)).toHaveText(['Qty', '4', '12', '16']);
  // The formula line stays under the table.
  await expect(body(page)).toContainText('TBLFM: @>$2=sum(@I..@-1)');
  expect(errors).toEqual([]);
});

test('Outliner: Move Item Up takes its children, and Zoom In shows one item alone (PEN-361)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page, /WebSocket|net::/);
  await setPlugin(page, 'app.penmoss.outliner', true);
  await openNote(page, 'Outline');
  const items = body(page).locator('li > p');
  await caretIn(page, 'Beta');
  await page.keyboard.press('ControlOrMeta+Shift+ArrowUp');
  await expect(items).toHaveText(['Beta', 'Beta one', 'Alpha', 'Alpha one', 'Gamma']);
  await page.keyboard.press('ControlOrMeta+KeyZ');
  await expect(items).toHaveText(['Alpha', 'Alpha one', 'Beta', 'Beta one', 'Gamma']);

  await caretIn(page, 'Beta');
  await page.keyboard.press('ControlOrMeta+Period');
  const crumb = page.getByTestId('zoom-crumb');
  await expect(crumb).toContainText('Beta');
  await expect(body(page).getByText('Alpha', { exact: true })).toBeHidden();
  await expect(body(page).getByText('Beta one', { exact: true })).toBeVisible();
  // Typing while zoomed edits the note itself.
  await page.keyboard.type(' two');
  await crumb.getByRole('button', { name: 'Whole Note' }).click();
  await expect(crumb).toBeHidden();
  await expect(items).toHaveText(['Alpha', 'Alpha one', 'Beta two', 'Beta one', 'Gamma']);
  expect(errors).toEqual([]);
});

test('Icons: Set Icon… on a note and a folder shows them in the tree and the tab, and they hide with the plugin (PEN-371)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page, /WebSocket|net::/);
  await setPlugin(page, 'app.penmoss.icons', true);
  await page.goto('/');
  const folder = page.getByRole('treeitem', { name: 'Plans' });
  await folder.click();
  const note = page.getByRole('treeitem', { name: 'Roadmap' });

  await note.click({ button: 'right' });
  await page.getByTestId('note-menu-set-icon').click();
  const picker = page.getByTestId('item-icon-picker');
  await picker.getByTestId('item-icon-picker-search').fill('rocket');
  await picker.locator('[data-value="lucide:rocket"]').click();
  await expect(picker).toHaveCount(0);
  await expect(note.locator('svg[data-lucide="rocket"]')).toBeVisible();

  // Its Colour: Change Icon…'s colour picker, applied at once to the icon it has.
  await note.click({ button: 'right' });
  await page.getByTestId('note-menu-set-icon').click();
  await picker.getByTestId('item-icon-colour-picker').click();
  await page
    .getByTestId('item-icon-colour-picker-picker')
    .getByRole('radio', { name: 'Red' })
    .click();
  await expect(note.locator('[data-item-icon="lucide:rocket red"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  const red = await note
    .locator('[data-item-icon="lucide:rocket red"]')
    .evaluate((icon) => getComputedStyle(icon).color);
  expect(red).not.toBe(
    await page
      .getByRole('treeitem', { name: 'Plans' })
      .evaluate((row) => getComputedStyle(row).color),
  );

  await folder.click({ button: 'right' });
  await page.getByTestId('folder-menu-set-icon').click();
  await picker.getByTestId('item-icon-picker-search').fill('star');
  await picker.locator('[data-value="lucide:star"]').click();
  await expect(folder.locator('svg[data-lucide="star"]')).toBeVisible();

  // The tab of the note shows its icon too.
  await note.click();
  await expect(
    page.getByTestId('tab-strip').locator('svg[data-lucide="rocket"]').first(),
  ).toBeVisible();

  // Off, every icon hides and Set Icon… goes; on again, they're back.
  await setPlugin(page, 'app.penmoss.icons', false);
  await page.goto('/');
  await expect(
    page.getByRole('treeitem', { name: 'Plans' }).locator('svg[data-lucide]'),
  ).toHaveCount(0);
  await page.getByRole('treeitem', { name: 'Plans' }).click({ button: 'right' });
  await expect(page.getByTestId('folder-menu-set-icon')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await setPlugin(page, 'app.penmoss.icons', true);
  await page.goto('/');
  await expect(
    page.getByRole('treeitem', { name: 'Plans' }).locator('svg[data-lucide="star"]'),
  ).toBeVisible();

  // Remove Icon puts the note's own icon back.
  await page.getByRole('treeitem', { name: 'Roadmap' }).click({ button: 'right' });
  await page.getByTestId('note-menu-remove-icon').click();
  await expect(
    page.getByRole('treeitem', { name: 'Roadmap' }).locator('svg[data-lucide]'),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});
