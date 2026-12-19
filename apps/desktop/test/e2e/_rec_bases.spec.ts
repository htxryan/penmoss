// Temporary recording for the manual testing guide (not committed): bases in notes and Properties on the Mac.
import { expect, test, type Page } from '@playwright/test';
import { go, removeDataDirs, turnOnPlugins } from './support';
import { caption, closeTerminal, openNote, start, terminal } from './_rec_mac';

test.afterAll(() => removeDataDirs());

const editor = (page: Page) => page.getByTestId('note-body').locator('.ProseMirror');
const embeds = (page: Page) => editor(page).getByTestId('base-embed');
const prow = (page: Page, name: string) => page.locator(`[data-testid="property-row"][data-property="${name}"]`);

async function endOfNote(page: Page) {
  await editor(page).click();
  await page.keyboard.press('Meta+ArrowDown');
  await page.keyboard.press('Enter');
}

test('record: Bases in notes and Properties', async ({}, testInfo) => {
  test.setTimeout(900_000);
  const s = await start('bases', 'Bases in notes, List and Map views, and the Properties page', testInfo);
  const { page, step } = s;
  await page.route('https://tiles.openfreemap.org/**', (route) => route.abort());
  await openNote(page, 'Shelf Notes');
  await expect(embeds(page).first()).toBeVisible({ timeout: 30_000 });
  await step('e1', '![[Books.base]] in a note: title, view tabs and rows, read-only; the title opens the base', async () => {
    const books = embeds(page).first();
    await expect(books).toHaveAttribute('data-state', 'ok');
    await expect(books.locator('.pm-embed-title')).toHaveText('Books');
    await expect(books.getByTestId('base-embed-row')).toHaveCount(4);
    await books.getByRole('tab', { name: 'Board' }).click();
    await page.waitForTimeout(1200);
    await books.getByRole('tab', { name: 'Table' }).click();
    await page.waitForTimeout(800);
    await books.locator('.pm-embed-title').click();
    await expect(page.getByTestId('base-page')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1000);
    await openNote(page, 'Shelf Notes');
    await caption(page, 'E1 · (Not shown: “Showing N of T · Open Base” needs a base of 50+ notes)');
    await page.waitForTimeout(1600);
  });
  await step('e2', '![[Books.base#Board]] opens on that view', async () => {
    await openNote(page, 'Errands');
    await endOfNote(page);
    await page.keyboard.type('![[Books.base#Board');
    await page.waitForTimeout(600);
    await page.keyboard.press('Escape');
    await page.keyboard.type(']]');
    await page.keyboard.press('Enter');
    const embed = embeds(page).last();
    await expect(embed).toHaveAttribute('data-state', 'ok', { timeout: 15_000 });
    await expect(embed.getByRole('tab', { name: 'Board', selected: true })).toBeVisible();
  }, 2000);
  await step('e3', 'A ```base block works, and file.hasLink(this.file) means this note', async () => {
    await openNote(page, 'Shelf Notes');
    const linked = embeds(page).nth(1);
    await linked.scrollIntoViewIfNeeded();
    await expect(linked.getByTestId('base-embed-row')).toHaveCount(1, { timeout: 15_000 });
    await expect(linked.getByTestId('base-embed-row')).toContainText('Dune');
  }, 2000);
  await step('e4', 'The embed updates as the notes in it change', async () => {
    await openNote(page, 'Reading', 'Books');
    const dune = page.getByTestId('base-row').filter({ hasText: 'Dune' });
    await dune.locator('.bx-choice').click();
    await page.getByRole('option', { name: 'Finished' }).first().click();
    await page.waitForTimeout(1000);
    await openNote(page, 'Shelf Notes');
    const row = embeds(page).first().getByTestId('base-embed-row').filter({ hasText: 'Dune' });
    await expect(row).toContainText('Finished', { timeout: 15_000 });
  }, 2000);
  await step('e5', '/Base inserts a block of the notes that link here', async () => {
    await openNote(page, 'Projects', 'Garden', 'Seed Order');
    await endOfNote(page);
    await page.keyboard.type('/Base');
    await page.waitForTimeout(900);
    await page.keyboard.press('Enter');
    const block = embeds(page).last();
    await expect(block.getByTestId('base-embed-row')).toContainText('Garden Plan', { timeout: 15_000 });
  }, 2000);
  await step('e6', 'Typing ![[ offers bases as well as notes', async () => {
    await openNote(page, 'Errands');
    await endOfNote(page);
    await page.keyboard.type('![[Boo');
    await expect(page.getByRole('option', { name: /Books/ }).first()).toBeVisible();
    await page.waitForTimeout(1500);
    await page.keyboard.press('Escape');
  });
  await step('e7', 'List layout: bullets, numbers or none; a separator, or indented properties', async () => {
    await openNote(page, 'Reading', 'Books');
    await page.getByTestId('base-view-tab').filter({ hasText: 'Reading List' }).click();
    const list = page.getByTestId('base-list');
    await expect(list).toBeVisible();
    await page.getByTestId('base-view-menu').click();
    await page.getByRole('menuitem', { name: 'View Settings…' }).click();
    const pop = page.getByTestId('base-view-settings');
    for (const m of ['Bullets', 'None', 'Numbers']) {
      await pop.getByRole('radio', { name: m }).click();
      await page.waitForTimeout(1000);
    }
    await pop.locator('.bx-sepinput').fill(' / ');
    await page.waitForTimeout(1200);
    await pop.getByLabel('Indent Properties').click();
    await page.waitForTimeout(1200);
    await expect(pop.locator('.bx-sepinput')).toHaveCount(0);
    await pop.getByLabel('Indent Properties').click();
    await page.keyboard.press('Escape');
  });
  await step('e8', 'Maps plugin: off until turned on; a Map view pins each note with coordinates', async () => {
    await turnOnPlugins(page, ['app.penmoss.maps']);
    await openNote(page, 'Reading', 'Books');
    await page.getByTestId('base-view-tab').filter({ hasText: 'Places' }).click();
    await expect(page.getByTestId('base-layout-frame')).toBeVisible({ timeout: 30_000 });
    const frame = page.frameLocator('[data-testid="base-layout-frame"]');
    await expect(frame.locator('.pin, li .open')).toHaveCount(4, { timeout: 30_000 });
    await page.waitForTimeout(1500);
    await page.getByTestId('base-view-menu').click();
    await page.getByRole('menuitem', { name: 'View Settings…' }).click();
    await expect(page.getByTestId('base-view-settings')).toContainText('Marker Coordinates');
    await page.waitForTimeout(1500);
    await page.keyboard.press('Escape');
    await frame.locator('.pin, li .open').first().click();
    await page.waitForTimeout(1200);
    const popup = frame.locator('.maplibregl-popup a, .maplibregl-popup button, .popup a, .popup button').first();
    if (await popup.isVisible().catch(() => false)) await popup.click();
    await expect(page.getByTestId('note-body')).toBeVisible({ timeout: 15_000 });
  }, 2000);
  await step('e10', 'Properties lists every property with its type, note count and options', async () => {
    await go(page, '/properties');
    await expect(page.getByTestId('properties-page')).toBeVisible({ timeout: 30_000 });
    for (const p of ['status', 'author', 'rating', 'place']) await expect(prow(page, p)).toBeVisible();
    await expect(prow(page, 'status').getByTestId('property-type')).toHaveValue('select');
    await expect(prow(page, 'rating').getByTestId('property-type')).toHaveValue('number');
  }, 2000);
  await step('e11', 'Change Type, Edit Options… and Notes with… work', async () => {
    await prow(page, 'rating').getByTestId('property-type').selectOption('text');
    await expect(prow(page, 'rating').getByTestId('property-type')).toHaveValue('text');
    await page.waitForTimeout(900);
    await prow(page, 'rating').getByTestId('property-type').selectOption('number');
    await prow(page, 'status').getByRole('button', { name: /Edit Options/ }).click();
    await page.waitForTimeout(1500);
    await page.keyboard.press('Escape');
    await prow(page, 'author').getByTestId('property-notes').click();
    const dlg = page.getByTestId('properties-notes-dialog');
    await expect(dlg.getByRole('link')).toHaveCount(4);
    await page.waitForTimeout(1200);
    await dlg.getByRole('button', { name: 'Close' }).click();
  });
  await step('e12', 'Rename… changes every note and base that names it; the toast counts them', async () => {
    await prow(page, 'author').getByRole('button', { name: 'Rename author…' }).click();
    await page.getByTestId('property-rename').fill('writer');
    await page.waitForTimeout(700);
    await page.getByTestId('property-rename').press('Enter');
    await expect(page.getByTestId('property-done-toast')).toBeVisible();
    await page.waitForTimeout(2200);
    await expect(prow(page, 'writer').getByTestId('property-notes')).toHaveText('4');
    await openNote(page, 'Reading', 'Books');
    await page.getByTestId('base-view-tab').filter({ hasText: 'Table' }).click();
    await expect(page.getByTestId('base-column').filter({ hasText: 'writer' })).toBeVisible({ timeout: 15_000 });
  }, 2000);
  await step('e13', 'Renaming into a name that exists says it merges, and merges the values', async () => {
    await go(page, '/properties');
    await prow(page, 'rating').getByRole('button', { name: 'Rename rating…' }).click();
    await page.getByTestId('property-rename').fill('writer');
    await expect(page.getByTestId('property-rename-merges')).toBeVisible();
    await page.waitForTimeout(1800);
    await page.keyboard.press('Escape');
  });
  await step('e14', 'Delete… asks first; Rename and Delete both Undo', async () => {
    await prow(page, 'place').getByRole('button', { name: 'Delete place…' }).click();
    const dialog = page.getByTestId('properties-delete-dialog');
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(1200);
    await dialog.getByRole('button', { name: 'Delete Property' }).click();
    await expect(prow(page, 'place')).toHaveCount(0);
    await page.waitForTimeout(1000);
    await page.getByTestId('property-done-toast').getByTestId('property-undo').click();
    await expect(prow(page, 'place')).toBeVisible();
    await page.waitForTimeout(800);
    await prow(page, 'writer').getByRole('button', { name: 'Rename writer…' }).click();
    await page.getByTestId('property-rename').fill('author');
    await page.getByTestId('property-rename').press('Enter');
    await page.waitForTimeout(1000);
    await page.getByTestId('property-done-toast').getByTestId('property-undo').click();
    await expect(prow(page, 'writer')).toBeVisible();
  }, 2000);
  await step('e15', 'Terminal: penmoss prop ls, tag ls, folder ls; an old name tells you the new one', async () => {
    await terminal(s, ['prop', 'ls'], /status/);
    await page.waitForTimeout(2500);
    await terminal(s, ['tag', 'ls'], /book/);
    await page.waitForTimeout(2500);
    const folders = await terminal(s, ['folder', 'ls'], undefined, true);
    await page.waitForTimeout(2500);
    const said = await terminal(s, ['props'], undefined, true);
    await page.waitForTimeout(2500);
    if (!/penmoss props is now penmoss prop ls/.test(said)) throw new Error('penmoss props did not name prop ls');
    if (/unknown folder command/.test(folders)) throw new Error('penmoss folder ls is not a command (new, rm, rename, mv, sort)');
  }, 1500);
  await closeTerminal(page);
  await s.stop();
});
