// Temporary recording for the manual testing guide (not committed): nine features as built-in plugins.
import { expect, seeded, test, type Page } from './fixtures';
import { caption, stepper } from './_rec';
import { SEED } from './_rec_seed';
import { body, setPlugin } from './support/app';

test.use({ actionTimeout: 10_000, viewport: { width: 1440, height: 900 }, video: { mode: 'on', size: { width: 1440, height: 900 } }, seed: SEED });

const idOf = (ids: readonly string[], title: string) => ids[SEED.notes.findIndex((n) => n.title === title)]!;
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

async function paletteHas(page: Page, query: string) {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const dialog = page.getByRole('dialog', { name: 'Command Palette' });
  await dialog.getByRole('combobox').fill(query);
  await page.waitForTimeout(1100);
  const n = await dialog.getByRole('option').filter({ hasText: query }).count();
  await page.keyboard.press('Escape');
  return n > 0;
}

async function noteMenuHas(page: Page, name: string) {
  await page.getByTestId('note-menu').click();
  await page.waitForTimeout(900);
  const n = await page.getByRole('menu', { name: 'Note Actions' }).getByRole('menuitem', { name }).count();
  await page.keyboard.press('Escape');
  return n > 0;
}

test('record: Built-ins', async ({ page, notebook }) => {
  test.setTimeout(900_000);
  const nb = seeded(notebook);
  const step = stepper(page, 'builtins', 'B');
  const open = async (title: string) => {
    await page.goto(`/notes/${idOf(nb.noteIds, title)}`);
    await ready(page);
    await page.waitForTimeout(600);
  };
  await page.goto('/settings/plugins');
  await caption(page, 'Nine features become built-in plugins (PEN-389 to 398) · Browser');
  await page.waitForTimeout(2000);

  await step('x1', 'Settings → Plugins lists the nine', async () => {
    for (const [id, name] of NINE) {
      const r = page.getByTestId(`plugin-row-${id}`);
      await expect(r).toContainText(name);
    }
    for (const [id] of NINE.slice(0, 5)) {
      await page.getByTestId(`plugin-row-${id}`).scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);
    }
    await page.getByTestId(`plugin-row-${NINE[8]![0]}`).scrollIntoViewIfNeeded();
    await page.waitForTimeout(1200);
  });

  await step('x5', 'Mermaid on: the diagram draws as a picture', async () => {
    await open('Diagram');
    await expect(body(page).locator('img.pm-diagram-picture, .pm-diagram svg').first()).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1200);
  });

  await step('x6', 'Token Count beside Length in the note’s Info panel', async () => {
    await open('Garden Plan');
    if (!(await page.getByTestId('note-info').isVisible())) await page.getByTestId('note-tab-info').click();
    await expect(page.getByTestId('info-tokens')).toHaveText(/\d+ tokens/);
    await page.getByTestId('info-tokens').scrollIntoViewIfNeeded();
    await page.waitForTimeout(1500);
  });

  await step('x3', 'Turning one off removes its commands, menu items and settings', async () => {
    await open('Errands');
    const before = { ws: await paletteHas(page, 'Save Workspace'), home: await noteMenuHas(page, 'Set as Homepage') };
    if (!before.ws || !before.home) throw new Error('not there while on');
    await setPlugin(page, 'app.penmoss.workspaces', false);
    await page.waitForTimeout(900);
    await setPlugin(page, 'app.penmoss.homepage', false);
    await page.waitForTimeout(900);
    await setPlugin(page, 'app.penmoss.token-count', false);
    await open('Errands');
    if (await paletteHas(page, 'Save Workspace')) throw new Error('Save Workspace still in the palette');
    if (await noteMenuHas(page, 'Set as Homepage')) throw new Error('Set as Homepage still in the note menu');
    await page.goto('/settings/note');
    await expect(page.getByTestId('on-launch-setting')).toHaveCount(0);
    await page.waitForTimeout(1200);
    await open('Garden Plan');
    if (!(await page.getByTestId('note-info').isVisible())) await page.getByTestId('note-tab-info').click();
    await expect(page.getByTestId('info-tokens')).toHaveCount(0);
    await page.waitForTimeout(1200);
  });

  await step('x4', 'Nothing in a note changes: a mermaid block shows its code, symbols stay text', async () => {
    await setPlugin(page, 'app.penmoss.mermaid', false);
    await page.waitForTimeout(900);
    await setPlugin(page, 'app.penmoss.line-symbols', false);
    await open('Diagram');
    await expect(body(page)).toContainText('Seed --> Sprout --> Harvest');
    await page.waitForTimeout(1500);
    await open('Sprint Plan');
    await expect(body(page)).toContainText('★ Verify Android');
    await page.waitForTimeout(1500);
  });

  await step('x7', 'App features (Dad Jokes, Homepage, Hover Previews, Saved Workspaces) sit under the Primary Notebook', async () => {
    await page.goto('/settings/plugins');
    await page.getByTestId('plugin-row-app.penmoss.dad-jokes').scrollIntoViewIfNeeded();
    await page.waitForTimeout(1800);
    for (const id of ['app.penmoss.mermaid', 'app.penmoss.line-symbols', 'app.penmoss.workspaces', 'app.penmoss.homepage', 'app.penmoss.token-count'])
      await setPlugin(page, id, true);
  });
  await caption(page, 'End of Built-in Plugins · Browser');
  await page.waitForTimeout(1500);
});
