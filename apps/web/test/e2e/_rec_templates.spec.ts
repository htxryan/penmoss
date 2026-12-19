// Temporary recording for the manual testing guide (not committed): templates, Note Composer, Outgoing Links, Random Note.
import { expect, seeded, test, type Page } from './fixtures';
import { caption, stepper } from './_rec';
import { SEED } from './_rec_seed';
import { body, setPlugin, ULID } from './support/app';

test.use({ actionTimeout: 10_000, viewport: { width: 1440, height: 900 }, video: { mode: 'on', size: { width: 1440, height: 900 } }, seed: SEED });

const idOf = (ids: readonly string[], title: string) => ids[SEED.notes.findIndex((n) => n.title === title)]!;
const tree = (page: Page) => page.getByRole('tree', { name: 'Folders and notes' });
const row = (page: Page, name: string | RegExp) => tree(page).getByRole('treeitem', { name, exact: typeof name === 'string' });
const ready = (page: Page) => expect(page.getByTestId('note-view').first()).toHaveAttribute('data-ready', 'true', { timeout: 15_000 });

async function palette(page: Page, title: string) {
  const box = page.getByRole('dialog', { name: 'Command Palette' });
  const selected = await page.evaluate(() => !(document.getSelection()?.isCollapsed ?? true));
  if (selected) await page.getByTestId('open-palette').first().click();
  else await page.keyboard.press('ControlOrMeta+KeyK');
  await box.getByRole('combobox').fill(title);
  await expect(box.getByRole('option').first()).toContainText(title.replace('…', ''));
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
}

async function pick(page: Page, text: string) {
  await page.waitForTimeout(500);
  await page.keyboard.type(text, { delay: 60 });
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
}

async function openFolder(page: Page, name: string) {
  const r = row(page, name);
  if ((await r.getAttribute('aria-expanded')) !== 'true') await r.click();
}

test('record: Templates', async ({ page, notebook }) => {
  test.setTimeout(900_000);
  const nb = seeded(notebook);
  const step = stepper(page, 'templates', 'B');
  await setPlugin(page, 'app.penmoss.templater', false);
  await page.goto('/');
  await expect(tree(page)).toBeVisible({ timeout: 30_000 });
  await caption(page, 'Templates, Note Composer, Outgoing Links, Random Note (PEN-363, 373) · Browser');
  await page.waitForTimeout(2000);

  await step('m1', 'Settings → Templates: pick a Templates folder', async () => {
    await page.goto('/settings/templates');
    const settings = page.getByTestId('templates-settings');
    await settings.getByTestId('templates-folder-choose').click();
    await pick(page, 'Templates');
    await expect(settings.getByTestId('templates-folder-setting')).toContainText('Templates');
    await settings.getByTestId('template-placeholders').scrollIntoViewIfNeeded();
    await page.waitForTimeout(1200);
  });

  await step('m2', 'New Note from Template… (from the New menu and the palette)', async () => {
    await page.goto('/');
    await expect(tree(page)).toBeVisible();
    const more = page.getByRole('button', { name: /More New|New…|New Menu/ }).first();
    if (await more.isVisible().catch(() => false)) {
      await more.click();
      await page.waitForTimeout(900);
      const item = page.getByRole('menuitem', { name: /New Note from Template/ });
      if (await item.isVisible().catch(() => false)) await item.click();
      else await page.keyboard.press('Escape');
    }
    if (!(await page.getByTestId('template-picker').isVisible().catch(() => false))) await palette(page, 'New Note from Template…');
    const picker = page.getByTestId('template-picker');
    await expect(picker).toBeVisible();
    await page.waitForTimeout(900);
    await pick(page, 'Meeting');
    await expect(page).toHaveURL(ULID);
    await ready(page);
    await expect(body(page)).toContainText(/Date: \d{4}-\d{2}-\d{2}/);
  });

  await step('m4', 'Placeholders fill: {{title}}, {{date:…}}, {{weekday}}; the template’s tag comes too', async () => {
    await expect(body(page)).toContainText(/\((Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\)/);
    await expect(body(page)).not.toContainText('{{');
    await expect(body(page)).toContainText('meeting');
    await page.waitForTimeout(1500);
  });

  await step('m3', 'Insert Template… at the cursor (note menu, and Template… in the / menu)', async () => {
    await page.goto(`/notes/${idOf(nb.noteIds, 'Errands')}`);
    await ready(page);
    await body(page).click();
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.keyboard.press('Enter');
    await page.getByTestId('note-menu').click();
    await page.getByRole('menuitem', { name: 'Insert Template…' }).click();
    await expect(page.getByTestId('template-picker')).toBeVisible();
    await pick(page, 'Meeting');
    await expect(body(page)).toContainText(/Date: \d{4}-\d{2}-\d{2}/);
    await page.waitForTimeout(1200);
    await page.keyboard.press('ControlOrMeta+KeyZ');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/templ', { delay: 80 });
    await page.waitForTimeout(900);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('template-picker')).toBeVisible();
    await pick(page, 'Meeting');
    await expect(body(page)).toContainText(/Date: \d{4}-\d{2}-\d{2}/);
    await page.waitForTimeout(1200);
  });

  await step('m5', 'Folder Templates: Add Folder Template…; New Note in a folder inside it starts from it', async () => {
    await page.goto('/settings/templates');
    const table = page.getByTestId('folder-templates');
    await table.scrollIntoViewIfNeeded();
    await table.getByTestId('folder-template-add').click();
    await pick(page, 'Projects');
    await expect(page.getByTestId('template-picker')).toBeVisible();
    await pick(page, 'Meeting');
    await expect(table.getByTestId('folder-template')).toContainText('Projects');
    await page.waitForTimeout(1300);
    await page.goto('/');
    await openFolder(page, 'Projects');
    await row(page, 'Garden').click();
    await page.getByRole('button', { name: /^New Note/ }).first().click();
    await expect(page).toHaveURL(ULID);
    await ready(page);
    await expect(body(page)).toContainText(/Date: \d{4}-\d{2}-\d{2}/);
    await page.waitForTimeout(1300);
  });

  await step('m6', 'Templater: {{prompt:…}} asks in Fill in Template, {{cursor}}, date maths', async () => {
    await setPlugin(page, 'app.penmoss.templater', true);
    await page.goto('/');
    await openFolder(page, 'Templates');
    await row(page, 'Templates').click();
    await page.getByRole('button', { name: /^New Note/ }).first().click();
    await expect(page.getByTestId('note-title')).toBeFocused();
    await page.keyboard.type('Standup {{date}}');
    await page.keyboard.press('Enter');
    for (const [i, line] of ['Who: {{prompt:Who?|Sam}}', 'Due {{date+7d}}, week {{week}}, {{longDate}}', 'Notes: {{cursor}}'].entries()) {
      if (i) await page.keyboard.press('Enter');
      await page.keyboard.type(line);
    }
    await page.waitForTimeout(1200);
    await palette(page, 'New Note from Template…');
    await pick(page, 'Standup');
    const q = page.getByTestId('template-questions');
    await expect(q).toBeVisible();
    await expect(q.getByTestId('template-question')).toHaveValue('Sam');
    await page.waitForTimeout(900);
    await q.getByTestId('template-question').fill('Priya');
    await page.waitForTimeout(700);
    await q.getByTestId('template-questions-done').click();
    await ready(page);
    await expect(page.getByTestId('note-title')).toHaveValue(/^Standup \d{4}-\d{2}-\d{2}$/);
    await expect(body(page)).toContainText('Who: Priya');
    await expect(body(page)).toContainText(/Due \d{4}-\d{2}-\d{2}, week (\d{4}-)?W\d+/);
    await page.keyboard.type('the cursor started here');
    await expect(body(page)).toContainText('Notes: the cursor started here');
    await page.waitForTimeout(1200);
  });

  await step('m7', 'Extract to New Note… on a selection and on a heading’s section (Leave Behind: Link)', async () => {
    await page.goto(`/notes/${idOf(nb.noteIds, 'Garden Plan')}`);
    await ready(page);
    await body(page).getByText('Every other day.').click();
    await palette(page, 'Extract to New Note…');
    const dialog = page.getByTestId('extract-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('extract-title')).toHaveValue('Watering');
    await page.waitForTimeout(1500);
    await dialog.getByTestId('extract-submit').click();
    await expect(page.getByTestId('extract-done')).toBeVisible();
    await expect(body(page).locator('a.pm-wikilink', { hasText: 'Watering' })).toBeVisible();
    await page.waitForTimeout(1200);
    const line = body(page).getByText(/Compost/);
    await line.click({ clickCount: 3 });
    await palette(page, 'Extract to New Note…');
    await expect(dialog).toBeVisible();
    await dialog.getByTestId('extract-title').fill('Compost');
    await page.waitForTimeout(1200);
    await dialog.getByTestId('extract-submit').click();
    await expect(body(page).locator('a.pm-wikilink', { hasText: 'Compost' })).toBeVisible();
    await page.waitForTimeout(1200);
  });

  await step('m8', 'Merge into Note… asks first, fixes links to the merged note, and puts it in Trash', async () => {
    await page.goto(`/notes/${idOf(nb.noteIds, 'Seed Order')}`);
    await ready(page);
    await palette(page, 'Merge into Note…');
    await expect(page.getByTestId('merge-picker')).toBeVisible();
    await pick(page, 'Garden Plan');
    const merge = page.getByTestId('merge-dialog');
    await expect(merge).toBeVisible();
    await page.waitForTimeout(1800);
    await merge.getByTestId('merge-submit').click();
    await expect(page.getByTestId('merge-done')).toBeVisible();
    await expect(page.getByTestId('note-title')).toHaveValue('Garden Plan');
    await expect(body(page)).toContainText('Order the seeds before March');
    await page.waitForTimeout(1500);
  });

  await step('m9', 'Links tab: Backlinks, then Outgoing Links with Create for missing notes and Link for mentions', async () => {
    await page.goto(`/notes/${idOf(nb.noteIds, 'Dune')}`);
    await ready(page);
    await body(page).click();
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Compare with Piranesi and [[Arrakis Map]]. ');
    await page.waitForTimeout(800);
    await page.getByTestId('note-tab-backlinks').click();
    const panel = page.getByRole('complementary', { name: 'Links' });
    const outgoing = panel.getByTestId('outgoing-links');
    await expect(outgoing.getByTestId('outgoing-linked')).toContainText('Arrakis Map');
    await expect(outgoing.getByTestId('outgoing-unlinked')).toContainText('Piranesi');
    await page.waitForTimeout(1500);
    await outgoing.getByTestId('outgoing-unlinked').getByRole('button', { name: 'Link Piranesi' }).click();
    await expect(body(page).locator('a.pm-wikilink', { hasText: 'Piranesi' })).toBeVisible();
    await page.waitForTimeout(1200);
    await outgoing.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByTestId('note-title')).toHaveValue('Arrakis Map');
    await page.waitForTimeout(1200);
  });

  await step('m10', 'Open Random Note, from the palette and from a folder’s menu', async () => {
    await page.goto(`/notes/${idOf(nb.noteIds, 'Errands')}`);
    await ready(page);
    await palette(page, 'Open Random Note');
    await expect(page.getByTestId('note-title')).not.toHaveValue('Errands');
    await page.waitForTimeout(1200);
    await row(page, 'Reading').click({ button: 'right' });
    await page.getByTestId('folder-menu-random').click();
    await ready(page);
    await expect(page.getByTestId('note-title')).toHaveValue(/Dune|Piranesi|Middlemarch|The Overstory/);
    await page.waitForTimeout(1200);
  });
  await caption(page, 'End of Templates · Browser');
  await page.waitForTimeout(1500);
});
