// Temporary recording for the manual testing guide (not committed): search operators, saved searches, Quick Access, aliases, graph.
import { expect, seeded, test, type Page } from './fixtures';
import { caption, stepper } from './_rec';
import { SEED } from './_rec_seed';

test.use({ actionTimeout: 10_000, viewport: { width: 1440, height: 900 }, video: { mode: 'on', size: { width: 1440, height: 900 } }, seed: SEED });

const idOf = (ids: readonly string[], title: string) => ids[SEED.notes.findIndex((n) => n.title === title)]!;
const overlay = (page: Page) => page.getByTestId('search');
const input = (page: Page) => overlay(page).getByRole('combobox', { name: 'Search notes' });
const results = (page: Page) => overlay(page).getByRole('listbox', { name: 'Search results' }).getByRole('option');

async function query(page: Page, q: string, expectTitles: string[], absent: string[] = []) {
  await input(page).fill(q);
  for (const t of expectTitles) await expect(results(page).filter({ hasText: t }).first()).toBeVisible({ timeout: 20_000 });
  for (const t of absent) await expect(results(page).filter({ hasText: t })).toHaveCount(0);
  await page.waitForTimeout(1300);
}

test('record: Search', async ({ page, notebook }) => {
  test.setTimeout(900_000);
  const nb = seeded(notebook);
  const step = stepper(page, 'search', 'B');
  const quick = page.getByTestId('quick-access');
  await page.goto('/');
  await expect(page.getByRole('tree', { name: 'Folders and notes' })).toBeVisible({ timeout: 30_000 });
  await caption(page, 'Search operators, saved searches, Quick Access, aliases, graph (PEN-378, 370, 365, 379) · Browser');
  await page.waitForTimeout(2000);

  await step('s1', 'Operators: path:, file:, tag:, line:, section:, task-todo:, [status:Reading], /regex/, and - to negate', async () => {
    await page.keyboard.press('ControlOrMeta+Shift+KeyF');
    await expect(input(page)).toBeFocused();
    await query(page, 'path:Projects/Garden', ['Garden Plan', 'Seed Order'], ['Dune']);
    await query(page, 'file:Dune', ['Dune'], ['Piranesi']);
    await query(page, 'tag:book', ['Dune', 'Piranesi'], ['Errands']);
    await query(page, 'line:(south fence)', ['Garden Plan'], ['Seed Order']);
    await query(page, 'section:(Watering other)', ['Garden Plan']);
    await query(page, 'task-todo:coffee', ['Errands'], ['Sprint Plan']);
    await query(page, '[status:Reading]', ['Dune'], ['Piranesi']);
    await query(page, '/Bed \\d/', ['Long Read'], ['Dune']);
    const problems: string[] = [];
    for (const q of ['tag:book -Dune', 'tag:book -file:Dune', 'halls -Dune']) {
      try {
        await query(page, q, ['Piranesi'], ['Dune']);
      } catch {
        problems.push(`“${q}” finds nothing`);
        await caption(page, `S1 · “${q}” should list Piranesi but lists nothing`, 'fail');
        await page.waitForTimeout(1800);
      }
    }
    if (problems.length) throw new Error(`negation: ${problems.join('; ')}`);
  });
  await step('s2', 'Aa (Match Case) changes the results', async () => {
    await input(page).fill('DUNE');
    await expect(results(page).filter({ hasText: 'Dune' }).first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1000);
    await overlay(page).getByTestId('search-match-case').click();
    await expect(results(page).filter({ hasText: 'Dune' })).toHaveCount(0, { timeout: 20_000 });
    await page.waitForTimeout(1300);
    await overlay(page).getByTestId('search-match-case').click();
  });
  await step('s3', 'Save Search… asks for a name with the search as placeholder; Enter empty keeps the search', async () => {
    await input(page).fill('tag:book');
    await expect(results(page).first()).toBeVisible({ timeout: 20_000 });
    await overlay(page).getByTestId('search-save').click();
    const field = overlay(page).getByTestId('search-name-field');
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute('placeholder', 'tag:book');
    await page.waitForTimeout(1200);
    await field.press('Enter');
    await expect(overlay(page).getByTestId('search-save-notice')).toHaveText('Saved to Quick Access.');
  });
  await step('s4', 'An empty Search lists the saved searches', async () => {
    await input(page).fill('');
    await expect(overlay(page).getByTestId('search-saved-item')).toHaveText([/tag:book/]);
    await page.waitForTimeout(1500);
    await page.keyboard.press('Escape');
  });
  await step('s5', 'Quick Access: Add to Quick Access on a folder; the saved search is there too', async () => {
    await expect(quick.locator('[data-kind="search"]')).toContainText('tag:book');
    const work = page.getByRole('tree', { name: 'Folders and notes' }).getByRole('treeitem', { name: 'Work', exact: true });
    await work.click({ button: 'right' });
    await page.getByTestId('folder-menu-quick-access').click();
    await expect(quick.locator('[data-kind="folder"]')).toContainText('Work');
  });
  await step('s6', 'Add Heading to Quick Access: the heading above the caret', async () => {
    await page.goto(`/notes/${idOf(nb.noteIds, 'Garden Plan')}`);
    await page.locator('.ProseMirror h2', { hasText: 'Watering' }).click();
    await page.keyboard.press('ControlOrMeta+KeyK');
    const palette = page.getByRole('dialog', { name: 'Command Palette' });
    await palette.getByRole('combobox', { name: 'Command Palette' }).fill('Add Heading to Quick');
    await page.waitForTimeout(800);
    await page.keyboard.press('Enter');
    await expect(quick.locator('[data-kind="heading"]')).toContainText('Watering');
  });
  await step('s7', 'Bookmark menu: Rename…, Move to New Group, Move to “Group”, Move Out of Group, Remove Group', async () => {
    const folder = quick.locator('[data-kind="folder"]');
    const heading = quick.locator('[data-kind="heading"]');
    await folder.click({ button: 'right' });
    await page.getByTestId('quick-access-new-group').click();
    const rename = quick.getByTestId('quick-access-rename');
    await rename.fill('Garden Work');
    await rename.press('Enter');
    const group = quick.getByTestId('quick-access-group');
    await expect(group).toContainText('Garden Work');
    await page.waitForTimeout(900);
    await heading.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to “Garden Work”' }).click();
    await expect(group.locator('.sb-quick-count')).toHaveText('2');
    await page.waitForTimeout(900);
    await heading.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Move Out of Group/ }).click();
    await expect(group.locator('.sb-quick-count')).toHaveText('1');
    await page.waitForTimeout(900);
    await group.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Rename/ }).click();
    await quick.getByTestId('quick-access-rename').fill('Garden Jobs');
    await quick.getByTestId('quick-access-rename').press('Enter');
    await expect(group).toContainText('Garden Jobs');
    await page.waitForTimeout(900);
    await group.click({ button: 'right' });
    await page.getByTestId('quick-access-remove').click();
    await expect(group).toHaveCount(0);
    await expect(folder).toBeVisible();
  });
  await step('s8', 'Aliases: [[ by an alias inserts [[Title|Alias]]; Quick Open finds it; Search says “Also Called”', async () => {
    await page.goto(`/notes/${idOf(nb.noteIds, 'Errands')}`);
    await page.locator('.ProseMirror').click();
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('See [[allot');
    const option = page.getByTestId('link-menu').getByRole('option').first();
    await expect(option).toContainText('Allotment');
    await page.waitForTimeout(1000);
    await page.keyboard.press('Enter');
    await expect(page.locator('.ProseMirror a.pm-wikilink', { hasText: 'Allotment' })).toHaveAttribute('data-note-id', idOf(nb.noteIds, 'Garden Plan'));
    await page.waitForTimeout(800);
    await page.keyboard.press('ControlOrMeta+KeyP');
    const qo = page.getByRole('dialog', { name: 'Quick Open' });
    await qo.getByRole('combobox').fill('veg patch');
    await expect(qo.getByRole('option').first()).toContainText('Garden Plan');
    await page.waitForTimeout(1000);
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+Shift+KeyF');
    await input(page).fill('veg patch');
    await expect(results(page).first()).toContainText('Also Called', { timeout: 20_000 });
    await page.waitForTimeout(1200);
    await page.keyboard.press('Escape');
  });
  await step('s9', 'Graph Filter takes operators; Unresolved Links and Attachments show as nodes', async () => {
    await page.goto('/graph');
    await expect(page.getByTestId('graph-canvas')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    const all = await page.getByTestId('graph-count').textContent();
    await page.getByTestId('graph-filter').fill('path:Projects');
    await expect(page.getByTestId('graph-count')).not.toHaveText(all!);
    await page.waitForTimeout(1500);
    await page.getByTestId('graph-filter').fill('');
    await page.getByTestId('graph-unresolved').check();
    await expect(page.getByTestId('graph-unresolved')).toBeChecked();
    await page.getByTestId('graph-attachments').check();
    await page.waitForTimeout(1500);
  });
  await step('s10', 'Colour Groups colour matching notes, with a legend', async () => {
    await page.getByTestId('graph-colour-groups').click();
    await page.getByTestId('graph-group-new').click();
    await page.getByTestId('graph-group-query').fill('tag:book');
    await page.getByTestId('graph-group-colour').click();
    await page.getByRole('radio').nth(2).click().catch(() => undefined);
    await expect(page.getByTestId('graph-legend')).toContainText('tag:book');
    await page.waitForTimeout(1500);
    await page.keyboard.press('Escape');
  });
  await step('s11', 'Display and Forces sliders change the graph; Restore Defaults resets them', async () => {
    await page.getByTestId('graph-tuning').click();
    await expect(page.getByTestId('graph-tuning-reset')).toBeDisabled();
    await page.getByTestId('graph-slider-linkDistance').fill('2.5');
    await page.getByTestId('graph-slider-linkThickness').fill('2');
    await expect(page.getByTestId('graph-tuning-reset')).toBeEnabled();
    await page.waitForTimeout(1800);
    await page.getByTestId('graph-tuning-reset').click();
    await expect(page.getByTestId('graph-tuning-reset')).toBeDisabled();
  }, 2000);
  await caption(page, 'End of Search · Browser');
  await page.waitForTimeout(1500);
});
