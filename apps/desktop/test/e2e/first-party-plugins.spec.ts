import { expect, test, type Page } from '@playwright/test';
import {
  body,
  gitNotebook,
  holdForProof,
  launch,
  type Launched,
  mainBounds,
  newNote,
  removeDataDirs,
  turnOnPlugins,
} from './support';

// The Obsidian community-plugin features shipped as Penmoss's own plugins (PEN-367, PEN-364,
// PEN-361, PEN-371) in the Mac app, where their service frames come from main's own runner
// (`penmoss-frame://runner`) and their files from the app's `plugins/`: Natural Language Dates'
// `@` list, Advanced Tables' sort from the command palette, Outliner's ⌘⇧↑, and Icons' Set Icon….

const opened: Launched[] = [];

test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
});
test.afterAll(() => removeDataDirs());

async function runCommand(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox', { name: 'Command Palette' }).fill(name);
  await expect(palette.getByRole('option').first()).toContainText(name);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
}

/**
 * Puts the caret in the line that says `text`, and waits until the editor has it there too: a
 * shortcut is the app's before it is the editor's, so it acts on the editor's caret.
 */
async function caretIn(page: Page, text: string) {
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

test('the shipped plugins answer the editor from main’s runner: dates, tables, lists and icons', async () => {
  test.setTimeout(300_000);
  const launched = await launch();
  opened.push(launched);
  const { app, page, errors } = launched;
  await mainBounds(app, { x: 0, y: 0, width: 1440, height: 900 });
  await gitNotebook(launched, 'Personal');
  // Each off until it's turned on (A1953).
  await turnOnPlugins(page, [
    'app.penmoss.dates',
    'app.penmoss.tables',
    'app.penmoss.outliner',
    'app.penmoss.icons',
  ]);

  // Natural Language Dates: @ and a day, picked from the editor's own list.
  await newNote(page, 'Errands', 'Call the dentist @tom');
  const menu = page.getByTestId('plugin-suggest-menu');
  await expect(menu.getByRole('option').first()).toContainText('Tomorrow', { timeout: 30_000 });
  await expect(page.getByTestId('plugin-service-frame').first()).toHaveAttribute(
    'src',
    /^penmoss-frame:\/\/runner\/frame\?g=/,
  );
  await holdForProof(page);
  await page.keyboard.press('Enter');
  await expect(body(page).locator('a.pm-wikilink')).toHaveCount(1);

  // Advanced Tables: sort by the caret's column from the command palette.
  await newNote(page, 'Harvest', '| Item | Qty |');
  await page.keyboard.press('Enter');
  const table = body(page).locator('table');
  await expect(table).toBeVisible();
  const rows: Array<[string, string]> = [
    ['Pears', '4'],
    ['Apples', '12'],
    ['Figs', '7'],
  ];
  for (const [item, qty] of rows) {
    await page.keyboard.type(item);
    await page.keyboard.press('Tab');
    await page.keyboard.type(qty);
    if (item !== 'Figs') await page.keyboard.press('Tab');
  }
  const qty = table.locator('tr').locator('td:nth-child(2), th:nth-child(2)');
  await expect(qty).toHaveText(['Qty', '4', '12', '7']);
  await runCommand(page, 'Sort Column Descending');
  await expect(qty).toHaveText(['Qty', '12', '7', '4']);
  await holdForProof(page);

  // Outliner: ⌘⇧↑ takes the item and the items under it above its neighbour.
  await newNote(page, 'Outline', '');
  await page.keyboard.type('- Alpha');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Alpha one');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.type('Beta');
  const items = body(page).locator('li > p');
  await expect(items).toHaveText(['Alpha', 'Alpha one', 'Beta']);
  await caretIn(page, 'Beta');
  await page.keyboard.press('ControlOrMeta+Shift+ArrowUp');
  await expect(items).toHaveText(['Beta', 'Alpha', 'Alpha one']);
  await holdForProof(page);

  // Icons: Set Icon… on the note in the sidebar, shown on its row.
  const row = page.getByRole('treeitem', { name: 'Outline' });
  await row.click({ button: 'right' });
  await page.getByTestId('note-menu-set-icon').click();
  const picker = page.getByTestId('item-icon-picker');
  await picker.getByTestId('item-icon-picker-search').fill('rocket');
  await picker.locator('[data-value="lucide:rocket"]').click();
  await expect(picker).toHaveCount(0);
  await expect(row.locator('svg[data-lucide="rocket"]')).toBeVisible();
  await holdForProof(page);
  expect(errors).toEqual([]);
});

test('the app’s own features as built-in plugins: off in a new notebook, then Mermaid, Token Count and Saved Workspaces once on (PEN-389)', async () => {
  test.setTimeout(300_000);
  const launched = await launch();
  opened.push(launched);
  const { app, page, errors } = launched;
  await mainBounds(app, { x: 0, y: 0, width: 1440, height: 900 });
  await gitNotebook(launched, 'Personal');

  // Off in a notebook that's new (A1953): no diagram, no Token Count, no Save Workspace….
  await newNote(page, 'Seed Diagram', '');
  await page.keyboard.type('```mermaid');
  await page.keyboard.press('Enter');
  await page.keyboard.type('graph TD\n  A[Seed] --> B[Sprout]');
  const diagram = body(page).locator('.pm-code-block[data-language="mermaid"]');
  await expect(diagram.locator('pre')).toContainText('A[Seed] --> B[Sprout]');
  await expect(diagram.locator('.pm-diagram')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox', { name: 'Command Palette' }).fill('Save Workspace');
  await expect(palette.getByRole('option')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await turnOnPlugins(page, [
    'app.penmoss.mermaid',
    'app.penmoss.token-count',
    'app.penmoss.workspaces',
  ]);
  await page.getByRole('treeitem', { name: 'Seed Diagram', exact: true }).click();
  // Mermaid draws in its frame from main's runner; the note shows the picture.
  await expect(diagram.locator('img.pm-diagram-picture')).toBeVisible({ timeout: 30_000 });
  await expect(
    page.locator('[data-testid="plugin-service-frame"][data-plugin="app.penmoss.mermaid"]'),
  ).toHaveAttribute('src', /^penmoss-frame:\/\/runner\/frame\?g=/);
  if (!(await page.getByTestId('note-info').isVisible())) {
    await page.getByTestId('note-tab-info').click();
  }
  await expect(page.getByTestId('info-tokens')).toContainText('tokens', { timeout: 30_000 });
  await page.keyboard.press('ControlOrMeta+KeyK');
  await palette.getByRole('combobox', { name: 'Command Palette' }).fill('Save Workspace');
  await expect(palette.getByRole('option').first()).toContainText('Save Workspace');
  await page.keyboard.press('Escape');
  await holdForProof(page);
  expect(errors).toEqual([]);
});
