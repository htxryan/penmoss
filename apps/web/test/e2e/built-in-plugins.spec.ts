/**
 * The app's own features that became built-in plugins (PEN-389): each shows while its plugin is
 * on in the notebook and goes, with its commands, menus and settings, while it's off. The
 * notebook here was on this device before, so each began on (keep-once), as it did for everyone.
 */
import { expect, test, type Page } from './fixtures';
import { notebookAction } from './notebook-actions';
import { body, collectErrors, newNote, setPlugin, ULID } from './support/app';

const TAG = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** The Command Palette's options for `query`, with the palette left open. */
async function paletteFor(page: Page, query: string) {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const dialog = page.getByRole('dialog', { name: 'Command Palette' });
  await dialog.getByRole('combobox').fill(query);
  return dialog.getByRole('option');
}

async function closePalette(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Command Palette' })).toBeHidden();
}

async function openNoteMenu(page: Page) {
  await page.getByTestId('note-menu').click();
  return page.getByRole('menu', { name: 'Note Actions' });
}

test('Line Symbols, Saved Workspaces and Homepage: their commands, menus and settings go while off', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await newNote(page, `Commands ${TAG}`, 'Plant in May.');

  // On: each is in the palette, the note's menu and Settings.
  await expect((await paletteFor(page, 'Save Workspace')).first()).toContainText('Save Workspace');
  await closePalette(page);
  await expect((await paletteFor(page, 'Symbol')).first()).toBeVisible();
  await closePalette(page);
  let menu = await openNoteMenu(page);
  await expect(menu.getByRole('menuitem', { name: 'Set as Homepage' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/settings/note');
  await expect(page.getByTestId('on-launch-setting')).toBeVisible();
  await expect(page.locator('.settings-side a[href$="/settings/symbols"]')).toBeVisible();

  for (const id of ['app.penmoss.line-symbols', 'app.penmoss.workspaces', 'app.penmoss.homepage'])
    await setPlugin(page, id, false);
  await page.goto('/');
  await page.getByRole('treeitem', { name: `Commands ${TAG}` }).click();
  await expect(page).toHaveURL(ULID);
  await expect(await paletteFor(page, 'Save Workspace')).toHaveCount(0);
  await closePalette(page);
  await expect(await paletteFor(page, 'Open Workspace')).toHaveCount(0);
  await closePalette(page);
  const symbols = await paletteFor(page, 'Symbol');
  await expect(symbols.filter({ hasText: /Symbol/ })).toHaveCount(0);
  await closePalette(page);
  menu = await openNoteMenu(page);
  await expect(menu.getByRole('menuitem', { name: 'Set as Homepage' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.goto('/settings/note');
  await expect(page.getByTestId('on-launch-setting')).toHaveCount(0);
  await page.goto('/settings');
  await expect(page.locator('.settings-side a[href$="/settings/symbols"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Mermaid Diagrams: drawn while on; off, the block is its code and Diagram: Mermaid goes', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.goto('/');
  await newNote(page, `Diagram ${TAG}`, '');
  await page.keyboard.type('```mermaid');
  await page.keyboard.press('Enter');
  await page.keyboard.type('graph TD\n  A[Seed] --> B[Sprout]');
  const diagram = body(page).locator('.pm-code-block[data-language="mermaid"]');
  await expect(diagram.locator('img.pm-diagram-picture')).toBeVisible({ timeout: 15_000 });

  await setPlugin(page, 'app.penmoss.mermaid', false);
  await page.goto('/');
  await page.getByRole('treeitem', { name: `Diagram ${TAG}` }).click();
  await expect(diagram.locator('pre')).toContainText('A[Seed] --> B[Sprout]');
  await expect(diagram.locator('.pm-diagram')).toHaveCount(0);
  await body(page).locator('p').last().click();
  await page.keyboard.type('/mermaid');
  await expect(page.getByRole('option', { name: /Diagram: Mermaid/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(await paletteFor(page, 'Diagram: Mermaid')).toHaveCount(0);
  await closePalette(page);
  expect(errors).toEqual([]);
});

test('Token Count and Footnotes Tab: in the note’s panel while on, gone while off', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await newNote(page, `Panel ${TAG}`, 'hello world');
  if (!(await page.getByTestId('note-info').isVisible())) {
    await page.getByTestId('note-tab-info').click();
  }
  await expect(page.getByTestId('info-tokens')).toHaveText('2 tokens');
  await expect(page.getByTestId('note-tab-footnotes')).toBeVisible();

  await setPlugin(page, 'app.penmoss.token-count', false);
  await setPlugin(page, 'app.penmoss.footnotes-tab', false);
  await page.goto('/');
  await page.getByRole('treeitem', { name: `Panel ${TAG}` }).click();
  await expect(page.getByTestId('note-tab-info')).toBeVisible();
  if (!(await page.getByTestId('note-info').isVisible())) {
    await page.getByTestId('note-tab-info').click();
  }
  await expect(page.getByTestId('note-details')).toBeVisible();
  await expect(page.getByTestId('info-tokens')).toHaveCount(0);
  await expect(page.getByTestId('note-tab-footnotes')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Note Keys: a folder’s keys and Key Counter… while on; off, no chip and no menu item', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.goto('/');
  await (await notebookAction(page, 'New Folder')).click();
  const input = page.getByRole('textbox', { name: 'New folder name' });
  await input.fill(`Issues ${TAG}`);
  await input.press('Enter');
  const folder = page.getByRole('treeitem', { name: `Issues ${TAG}`, exact: true });
  await folder.click({ button: 'right' });
  await page.getByTestId('folder-menu-keys').click();
  await page.getByTestId('folder-key-prefix').fill('KEY');
  await page.getByTestId('folder-keys-save').click();
  await folder.hover();
  await folder.getByTestId('folder-row-new').click();
  await page.getByTestId('folder-new-note').click();
  await expect(page).toHaveURL(ULID);
  await expect(page.getByTestId('note-key-chip')).toHaveText('KEY-1');
  await expect(page.getByTestId('tab-strip').getByRole('tab').first()).toContainText('KEY-1');
  const url = page.url();

  await setPlugin(page, 'app.penmoss.note-keys', false);
  await page.goto(url);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('note-key-chip')).toHaveCount(0);
  await expect(page.getByTestId('tab-strip').getByRole('tab').first()).not.toContainText('KEY-1');
  await expect(folder.getByTestId('folder-key-prefix')).toHaveCount(0);
  await folder.click({ button: 'right' });
  await expect(page.getByTestId('folder-menu-keys')).toHaveCount(0);
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('Hover Previews: ⌘ over a link shows its note while on, nothing while off', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const target = `Beds ${TAG}`;
  await newNote(page, target, 'Tomatoes in the north bed.');
  await newNote(page, `Plan ${TAG}`, 'See ');
  await page.keyboard.type(`[[${target}`);
  await expect(page.getByTestId('link-menu').getByRole('option').first()).toContainText(target);
  await page.keyboard.press('Enter');
  const link = body(page).locator('a.pm-wikilink').first();
  const preview = page.getByTestId('link-preview');
  await link.hover();
  await page.keyboard.down('ControlOrMeta');
  await expect(preview).toBeVisible();
  await page.keyboard.up('ControlOrMeta');
  await page.keyboard.press('Escape');

  await setPlugin(page, 'app.penmoss.hover-previews', false);
  await page.goto('/');
  await page.getByRole('treeitem', { name: `Plan ${TAG}` }).click();
  await expect(link).toBeVisible();
  await page.mouse.move(10, 10);
  await link.hover();
  await page.keyboard.down('ControlOrMeta');
  await page.waitForTimeout(600);
  await expect(preview).toHaveCount(0);
  await page.keyboard.up('ControlOrMeta');
  expect(errors).toEqual([]);
});
