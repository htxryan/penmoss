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

// PEN-375 to PEN-377 in the Mac app: a base's List and Map views, a base shown in a note by
// `![[` and by /Base, and the Properties page renaming a property in every note and base.

const opened: Launched[] = [];

test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
});
test.afterAll(() => removeDataDirs());

const metadata = (page: Page) => page.getByRole('complementary', { name: 'Metadata' });

/** Add Property… in the note's Metadata, and its first value. */
async function addProperty(page: Page, name: string, value: string) {
  const panel = metadata(page);
  await panel.getByTestId('property-add').click();
  await panel.getByTestId('property-form-name').fill(name);
  await panel.getByTestId('property-form-type').selectOption({ label: 'Text' });
  await panel.getByTestId('property-form-submit').click();
  const field = panel
    .locator(`[data-testid="property"][data-property="${name}"]`)
    .getByTestId('property-value');
  await field.fill(value);
  await field.press('Enter');
}

/** Runs a command from the palette by its name. */
async function runCommand(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await expect(palette).toBeVisible();
  await palette.getByRole('combobox', { name: 'Command Palette' }).fill(name);
  await expect(palette.getByRole('option').first()).toContainText(name);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
}

/** Adds a view of a layout from the view tabs' +. */
async function addView(page: Page, name: string, layout: string) {
  await page.getByTestId('base-add-view').click();
  const box = page.getByTestId('base-new-view');
  await box.getByRole('textbox', { name: 'View Name' }).fill(name);
  await box.locator('label', { hasText: layout }).click();
  await box.getByRole('button', { name: 'Add View' }).click();
}

test('a List and a Map, a base in a note, and Properties renaming one everywhere', async () => {
  test.setTimeout(300_000);
  const launched = await launch();
  opened.push(launched);
  const { app, page, errors } = launched;
  await mainBounds(app, { x: 0, y: 0, width: 1440, height: 900 });
  // No network in the VM's tests: the map falls back to its plain style, its pins still placed.
  await page.route('https://tiles.openfreemap.org/**', (route) => route.abort());
  await gitNotebook(launched, 'Personal');
  await turnOnPlugins(page, ['app.penmoss.maps']);

  await newNote(page, 'Dune', 'A desert planet.');
  await addProperty(page, 'status', 'Reading');
  await addProperty(page, 'place', '51.5, -0.12');
  await newNote(page, 'Piranesi', 'A house of halls.');
  await addProperty(page, 'status', 'Finished');
  await addProperty(page, 'place', '48.85, 2.35');

  await runCommand(page, 'New Base');
  await page.getByTestId('new-base-blank').click();
  await expect(page.getByTestId('base-page')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('base-menu').click();
  await page.getByRole('menuitem', { name: 'Rename Base' }).click();
  await page.getByRole('textbox', { name: 'Base Name' }).fill('Reading');
  await page.getByRole('textbox', { name: 'Base Name' }).press('Enter');

  // A List (PEN-376): a line a note.
  await addView(page, 'Shelf', 'List');
  await expect(page.getByTestId('base-list')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('base-list-item').filter({ hasText: 'Dune' })).toHaveCount(1);
  await holdForProof(page);

  // A Map, drawn by the Maps plugin in its frame once it knows where the coordinates are.
  await addView(page, 'Places', 'Map');
  await expect(page.getByTestId('base-layout-frame')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('base-view-menu').click();
  await page.getByRole('menuitem', { name: /^View Settings/ }).click();
  await page
    .getByTestId('base-view-settings')
    .getByLabel('Marker Coordinates')
    .selectOption({ label: 'place' });
  await page.keyboard.press('Escape');
  const frame = page.frameLocator('[data-testid="base-layout-frame"]');
  await expect(frame.locator('.pin, li .open')).toHaveCount(2, { timeout: 30_000 });
  await page.screenshot({ path: test.info().outputPath('map.png') });
  await holdForProof(page);

  // A base in a note (PEN-375): ![[ offers it, and /Base adds a block of the notes linking here.
  await newNote(page, 'Shelf Notes', 'Books I keep.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('![[Readi');
  await page
    .getByRole('option', { name: /Reading/ })
    .first()
    .click();
  const embeds = body(page).getByTestId('base-embed');
  await expect(embeds.first()).toHaveAttribute('data-state', 'ok', { timeout: 30_000 });
  await expect(
    embeds.first().getByTestId('base-embed-row').filter({ hasText: 'Piranesi' }),
  ).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/Base');
  await page.keyboard.press('Enter');
  await expect(embeds).toHaveCount(2, { timeout: 30_000 });
  await page.screenshot({ path: test.info().outputPath('embeds.png') });
  await holdForProof(page);

  // Properties (PEN-377): status renamed to stage in both notes and in the base.
  await runCommand(page, 'Properties');
  await expect(page.getByTestId('properties-page')).toBeVisible({ timeout: 30_000 });
  const row = (name: string) =>
    page.locator(`[data-testid="property-row"][data-property="${name}"]`);
  await expect(row('status').getByTestId('property-notes')).toHaveText('2');
  await row('status').getByRole('button', { name: 'Rename status…' }).click();
  await page.getByTestId('property-rename').fill('stage');
  await page.getByTestId('property-rename').press('Enter');
  await expect(page.getByTestId('property-done-toast')).toContainText('Renamed status to stage');
  await expect(row('stage').getByTestId('property-notes')).toHaveText('2');
  await page.screenshot({ path: test.info().outputPath('properties.png') });
  await holdForProof(page);
  expect(errors.filter((each) => !/openfreemap|net::ERR_FAILED|WebGL/.test(each))).toEqual([]);
});
