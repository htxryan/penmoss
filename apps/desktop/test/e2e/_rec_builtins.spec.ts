// Temporary recording for the manual testing guide (not committed), Mac: nine features as built-in plugins.
import { expect, test, type Page } from '@playwright/test';
import { go, removeDataDirs } from './support';
import { menu, openNote, start } from './_rec_mac';

test.afterAll(() => removeDataDirs());

const body = (page: Page) => page.getByTestId('note-body').first().locator('.ProseMirror');
const ready = (page: Page) => expect(page.getByTestId('note-view').first()).toHaveAttribute('data-ready', 'true', { timeout: 15_000 });
const NINE: [string, string][] = [
  ['app.penmoss.mermaid', 'Mermaid'],
  ['app.penmoss.token-count', 'Token Count'],
  ['app.penmoss.line-symbols', 'Line Symbols'],
  ['app.penmoss.note-keys', 'Note Keys'],
  ['app.penmoss.footnotes-tab', 'Footnotes'],
  ['app.penmoss.hover-previews', 'Hover Previews'],
  ['app.penmoss.workspaces', 'Saved Workspaces'],
  ['app.penmoss.homepage', 'Homepage'],
  ['app.penmoss.dad-jokes', 'Dad Jokes'],
];
const sw = (page: Page, id: string) => page.getByTestId(`plugin-row-${id}`).getByTestId('plugin-switch');

async function setOn(page: Page, id: string, on: boolean) {
  await go(page, '/settings/plugins');
  const t = sw(page, id);
  await t.scrollIntoViewIfNeeded();
  if ((await t.isChecked()) !== on) {
    await t.click();
    if (on) await page.getByRole('dialog').getByRole('button', { name: 'Turn On' }).click();
  }
  if (on) await expect(t).toBeChecked();
  else await expect(t).not.toBeChecked();
  await page.waitForTimeout(700);
}

async function paletteHas(page: Page, query: string) {
  await page.keyboard.press('Meta+KeyK');
  const dialog = page.getByRole('dialog', { name: 'Command Palette' });
  await dialog.getByRole('combobox').fill(query);
  await page.waitForTimeout(1100);
  const n = await dialog.getByRole('option').filter({ hasText: query }).count();
  await page.keyboard.press('Escape');
  return n > 0;
}

test('record: Built-ins', async ({}, testInfo) => {
  test.setTimeout(900_000);
  const s = await start('builtins', 'Nine features become built-in plugins', testInfo);
  const { page, step } = s;

  await step('x2', 'A new notebook starts with all nine off', async () => {
    await go(page, '/settings/plugins');
    for (const [id] of NINE) {
      await sw(page, id).scrollIntoViewIfNeeded();
      await expect(sw(page, id)).not.toBeChecked();
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(1000);
  });

  await step('x1', 'Settings → Plugins lists Mermaid, Token Count, Line Symbols, Note Keys, Footnotes Tab, Hover Previews, Saved Workspaces, Homepage and Dad Jokes', async () => {
    for (const [id, name] of NINE) await expect(page.getByTestId(`plugin-row-${id}`)).toContainText(name);
    await page.getByTestId(`plugin-row-${NINE[0]![0]}`).scrollIntoViewIfNeeded();
    await page.waitForTimeout(1500);
  });

  await step('x4', 'Off, nothing in a note changes: a mermaid block shows its code, symbols stay text', async () => {
    await openNote(page, 'Diagram');
    await ready(page);
    await expect(body(page)).toContainText('Seed --> Sprout --> Harvest');
    await page.waitForTimeout(1500);
    await openNote(page, 'Work', 'Sprint Plan');
    await ready(page);
    await expect(body(page)).toContainText('★ Verify Android');
    await page.waitForTimeout(1500);
  });

  await step('x5', 'Mermaid on: the diagram draws as a picture', async () => {
    await setOn(page, 'app.penmoss.mermaid', true);
    await openNote(page, 'Diagram');
    await ready(page);
    await expect(body(page).locator('img.pm-diagram-picture, .pm-diagram svg').first()).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1500);
  });

  await step('x6', 'Token Count on: tokens beside Length in the Info panel', async () => {
    await setOn(page, 'app.penmoss.token-count', true);
    await openNote(page, 'Projects', 'Garden', 'Garden Plan');
    await ready(page);
    if (!(await page.getByTestId('note-info').isVisible())) await page.getByTestId('note-tab-info').click();
    await expect(page.getByTestId('info-tokens')).toHaveText(/\d+ tokens/);
    await page.getByTestId('info-tokens').scrollIntoViewIfNeeded();
    await page.waitForTimeout(1500);
  });

  await step('x3', 'Saved Workspaces on: its palette command and Window menu item; off again: both gone', async () => {
    await setOn(page, 'app.penmoss.workspaces', true);
    await openNote(page, 'Errands');
    await ready(page);
    if (!(await paletteHas(page, 'Save Workspace'))) throw new Error('Save Workspace missing while on');
    await menu(s.launched, 'Window', 'Save Workspace…');
    await expect(page.getByTestId('workspaces-dialog')).toBeVisible();
    await page.waitForTimeout(1200);
    await page.keyboard.press('Escape');
    await setOn(page, 'app.penmoss.workspaces', false);
    await openNote(page, 'Errands');
    if (await paletteHas(page, 'Save Workspace')) throw new Error('Save Workspace still in the palette');
    const inMenu = await s.launched.app.evaluate(({ Menu }) =>
      (Menu.getApplicationMenu()!.items.find((i) => i.label === 'Window')?.submenu?.items ?? []).some((i) => i.label.startsWith('Save Workspace') && i.visible),
    );
    if (inMenu) throw new Error('Save Workspace… still in the Window menu');
    await page.waitForTimeout(900);
  });

  await step('x7', 'App features (Dad Jokes, Homepage, Hover Previews, Saved Workspaces) sit under the Primary Notebook', async () => {
    await go(page, '/settings/plugins');
    await page.getByTestId('plugin-row-app.penmoss.dad-jokes').scrollIntoViewIfNeeded();
    await page.waitForTimeout(2000);
  });
  await s.stop();
});
