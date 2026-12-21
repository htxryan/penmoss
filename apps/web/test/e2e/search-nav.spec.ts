// Search and navigation (PEN-378, PEN-370, PEN-365, PEN-379): search operators, Match Case and
// saved searches; Quick Access's folders, headings, searches and groups; a note's aliases in
// search, `[[` and quick open; and the graph's Filter, Unresolved Links, Attachments and colour
// groups, kept by the notebook for every device.
import { createHash } from 'node:crypto';
import { expect, test, type Page } from './fixtures';
import { collectErrors } from './support/app';
import { storedSetting } from './stored';

const SHOTS = process.env['PENMOSS_EVIDENCE'];

/** A 1×1 PNG, shown by Garden plan: the graph's attachment. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const SHA = createHash('sha256').update(PNG).digest('hex');

test.use({
  seed: {
    name: 'Garden',
    folders: ['Projects', 'Projects/Work'],
    images: [new Uint8Array(PNG)],
    notes: [
      {
        title: 'Seed order',
        markdown:
          '## Spring\n\nOrder the seeds before 2026-03.\n\n- [ ] review the beds\n- [x] buy compost\n',
        folder: 'Projects/Work',
      },
      {
        title: 'Garden plan',
        markdown: `Raised beds.\n\nSee [[Seed order]] and [[Greenhouse ideas]].\n\n![](attachments/${SHA}.png)\n`,
        properties: { aliases: ['Veg patch', 'Allotment'] },
      },
      { title: 'Mars notes', markdown: 'Mars is red.\n' },
      { title: 'Lone note', markdown: 'Nothing links here.\n' },
    ],
  },
});

const section = (page: Page, name: string) =>
  page.getByTestId('source-section').and(page.getByRole('region', { name, exact: true }));

async function synced(page: Page): Promise<void> {
  await expect(section(page, 'Garden').getByTestId('section-sync')).toHaveAttribute(
    'data-state',
    'synced',
    { timeout: 40_000 },
  );
}

const overlay = (page: Page) => page.getByTestId('search');
const input = (page: Page) => overlay(page).getByRole('combobox', { name: 'Search notes' });
const resultIds = (page: Page) =>
  overlay(page)
    .getByRole('listbox', { name: 'Search results' })
    .getByRole('option')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-note-id')));

test('search operators, Match Case, aliases and a saved search in Quick Access', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const [seed, plan, mars] = notebook!.noteIds;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await synced(page);
  await page.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(input(page)).toBeFocused();

  // Operators: a folder, an open task, a regular expression, a section.
  for (const query of [
    'path:Projects/Work',
    'task-todo:review',
    '/\\d{4}-\\d{2}/',
    'section:(spring seeds)',
  ]) {
    await input(page).fill(query);
    await expect.poll(() => resultIds(page), { timeout: 20_000 }).toEqual([seed]);
  }
  await input(page).fill('task-todo:compost');
  await expect(overlay(page).getByText('No notes match “task-todo:compost”')).toBeVisible();

  // Match Case: MARS finds nothing as cased, Mars notes when not.
  await input(page).fill('MARS');
  await expect.poll(() => resultIds(page)).toEqual([mars]);
  await overlay(page).getByTestId('search-match-case').click();
  await expect(overlay(page).getByTestId('search-match-case')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect.poll(() => resultIds(page)).toEqual([]);
  await input(page).fill('Mars');
  await expect.poll(() => resultIds(page)).toEqual([mars]);
  await overlay(page).getByTestId('search-match-case').click();

  // An alias finds its note first, saying which name matched.
  await input(page).fill('veg patch');
  await expect.poll(async () => (await resultIds(page))[0]).toBe(plan);
  await expect(
    overlay(page).getByRole('listbox', { name: 'Search results' }).getByRole('option').first(),
  ).toContainText('Also Called Veg patch');

  // Save Search pins the search to Quick Access.
  await input(page).fill('path:Projects/Work');
  await expect.poll(() => resultIds(page)).toEqual([seed]);
  await overlay(page).getByTestId('search-save').click();
  // Escape puts the name away, not Search.
  await expect(overlay(page).getByTestId('search-name-field')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(overlay(page).getByTestId('search-name')).toBeHidden();
  await expect(overlay(page)).toBeVisible();
  await overlay(page).getByTestId('search-save').click();
  // It asks for a name, the query its placeholder: Save with nothing typed keeps the query.
  await expect(overlay(page).getByTestId('search-name-field')).toBeFocused();
  await expect(overlay(page).getByTestId('search-name-field')).toHaveAttribute(
    'placeholder',
    'path:Projects/Work',
  );
  await overlay(page).getByTestId('search-name-save').click();
  await expect(overlay(page).getByTestId('search-save-notice')).toHaveText(
    'Saved to Quick Access.',
  );
  await expect(overlay(page).getByTestId('search-save')).toHaveAttribute('aria-pressed', 'true');
  if (SHOTS) await overlay(page).screenshot({ path: `${SHOTS}/search-operators-saved.png` });
  // Escape closes Search from its buttons too, not only from the field.
  await overlay(page).getByTestId('search-save').focus();
  await page.keyboard.press('Escape');
  await expect(overlay(page)).toBeHidden();
  // An empty search lists the saved searches.
  await page.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(input(page)).toBeFocused();
  await input(page).fill('');
  await expect(overlay(page).getByTestId('search-saved-item')).toHaveText([/path:Projects\/Work/]);
  await page.keyboard.press('Escape');
  await expect(overlay(page)).toBeHidden();

  const saved = page
    .getByTestId('quick-access')
    .locator('[data-kind="search"]')
    .getByText('path:Projects/Work');
  await expect(saved).toBeVisible();
  await expect
    .poll(async () => JSON.stringify(await storedSetting(page, 'quickAccess.bookmarks')))
    .toContain('"kind":"search"');
  // Its bookmark opens the search again.
  await saved.click();
  await expect(input(page)).toHaveValue('path:Projects/Work');
  await expect.poll(() => resultIds(page)).toEqual([seed]);
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('Quick Access pins a folder and a heading, and groups them', async ({ page, notebook }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const [seed] = notebook!.noteIds;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await synced(page);
  const quick = page.getByTestId('quick-access');

  // A folder, from its menu in the tree.
  const projects = section(page, 'Garden').getByRole('treeitem', { name: 'Projects', exact: true });
  await projects.click();
  const folderRow = section(page, 'Garden').getByRole('treeitem', { name: 'Work', exact: true });
  await folderRow.click({ button: 'right' });
  await expect(page.getByTestId('folder-menu-quick-access')).toHaveText('Add to Quick Access');
  await page.getByTestId('folder-menu-quick-access').click();
  const folder = quick.locator('[data-kind="folder"]');
  await expect(folder).toContainText('Work');

  // A heading, from the command with the caret in it.
  await page.goto(`/notes/${seed}`);
  await page.locator('.ProseMirror h2', { hasText: 'Spring' }).click();
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox', { name: 'Command Palette' }).fill('Add Heading to Quick');
  await expect(palette.getByRole('option').first()).toContainText('Add Heading to Quick Access');
  await page.keyboard.press('Enter');
  const heading = quick.locator('[data-kind="heading"]');
  await expect(heading).toContainText('Spring');
  await expect(heading).toContainText('Seed order');

  // Move to New Group: a group named in place, holding the folder.
  await folder.click({ button: 'right' });
  await page.getByTestId('quick-access-new-group').click();
  const rename = quick.getByTestId('quick-access-rename');
  await expect(rename).toBeFocused();
  await rename.fill('Work Stuff');
  await rename.press('Enter');
  const group = quick.getByTestId('quick-access-group');
  await expect(group).toContainText('Work Stuff');
  // The heading joins it.
  await heading.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to “Work Stuff”' }).click();
  await expect(group.locator('.sb-quick-count')).toHaveText('2');
  if (SHOTS) await quick.screenshot({ path: `${SHOTS}/quick-access-group.png` });
  await expect
    .poll(async () => {
      const list = (await storedSetting(page, 'quickAccess.bookmarks')) as {
        kind: string;
        items?: { kind: string }[];
      }[];
      return list?.find((item) => item.kind === 'group')?.items?.map((item) => item.kind);
    })
    .toEqual(['folder', 'heading']);

  // Collapsed, its bookmarks hide; the folder, shown again, is revealed in the tree.
  await group.click();
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await expect(folder).toHaveCount(0);
  await group.click();
  await folder.click();
  await expect(folderRow).toBeFocused();

  // Removing the group keeps its bookmarks, in its place.
  await group.click({ button: 'right' });
  await page.getByTestId('quick-access-remove').click();
  await expect(group).toHaveCount(0);
  await expect(folder).toBeVisible();
  await expect(heading).toBeVisible();
  expect(errors).toEqual([]);
});

test('an alias links from [[ and opens from quick open', async ({ page, notebook }) => {
  // It takes about 26 s on this Mac, too near the 30 s default: as the file's other tests.
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const [, plan, , lone] = notebook!.noteIds;
  await page.goto(`/notes/${lone}`);
  await synced(page);
  await page.locator('.ProseMirror p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' [[allot');
  const menu = page.getByTestId('link-menu');
  const option = menu.getByRole('option').first();
  await expect(option).toContainText('Allotment');
  await expect(option).toContainText('Garden plan');
  if (SHOTS) await menu.screenshot({ path: `${SHOTS}/alias-link-menu.png` });
  await page.keyboard.press('Enter');
  // The link goes to the note's title and shows the alias.
  const link = page.locator('.ProseMirror a.pm-wikilink', { hasText: 'Allotment' });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('data-note-id', plan!);

  await page.keyboard.press('ControlOrMeta+KeyP');
  const quick = page.getByRole('dialog', { name: 'Quick Open' });
  await quick.getByRole('combobox').fill('veg patch');
  await expect(quick.getByRole('option').first()).toContainText('Garden plan');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/notes/${plan}$`));
  expect(errors).toEqual([]);
});

type Inspector = {
  settled: boolean;
  nodeCount: number;
  positionOf(id: string): unknown;
  colourOf(id: string): number | null | undefined;
};

const graphOf = (page: Page) =>
  page.getByTestId('graph-canvas').evaluate((element) => {
    const graph = (element as unknown as { penmossGraph: Inspector }).penmossGraph;
    return { nodes: graph.nodeCount, settled: graph.settled };
  });

const shows = (page: Page, id: string) =>
  page
    .getByTestId('graph-canvas')
    .evaluate(
      (element, node) =>
        (element as unknown as { penmossGraph: Inspector }).penmossGraph.positionOf(node) !== null,
      id,
    );

const colourOf = (page: Page, id: string) =>
  page
    .getByTestId('graph-canvas')
    .evaluate(
      (element, node) =>
        (element as unknown as { penmossGraph: Inspector }).penmossGraph.colourOf(node) ?? null,
      id,
    );

test('the graph filters by a search, shows unresolved links and attachments, and colours groups', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const [seed, plan, mars, lone] = notebook!.noteIds;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await synced(page);
  await page.goto('/graph');
  await expect(page.getByTestId('graph-canvas')).toBeVisible();
  await expect.poll(async () => (await graphOf(page)).nodes).toBe(4);

  // The Filter: only what its search finds.
  await page.getByTestId('graph-filter').fill('path:Projects');
  await expect.poll(() => shows(page, lone!)).toBe(false);
  expect(await shows(page, seed!)).toBe(true);
  await expect(page.getByTestId('graph-count')).toHaveText('1 note · 0 links');
  await page.getByTestId('graph-filter').fill('');
  await expect.poll(async () => (await graphOf(page)).nodes).toBe(4);

  // A link to a note that does not exist, and a picture: one node each.
  const counted = await page.getByTestId('graph-count').textContent();
  await page.getByTestId('graph-unresolved').check();
  await expect.poll(() => shows(page, 'unresolved:greenhouse ideas')).toBe(true);
  await page.getByTestId('graph-attachments').check();
  await expect.poll(() => shows(page, `attachment:attachments/${SHA}.png`)).toBe(true);
  // Neither is counted as a note or a link.
  await expect(page.getByTestId('graph-count')).toHaveText(counted!);

  // A colour group: Mars notes in the first colour, the rest ungrouped.
  await page.getByTestId('graph-colour-groups').click();
  await page.getByTestId('graph-group-new').click();
  await page.getByTestId('graph-group-query').fill('Mars');
  await expect.poll(() => colourOf(page, mars!)).toBe(0);
  expect(await colourOf(page, plan!)).toBeNull();
  await page.getByTestId('graph-group-colour').click();
  await expect.poll(() => colourOf(page, mars!)).toBe(1);
  await expect(page.getByTestId('graph-legend')).toContainText('Mars');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/graph-colour-groups.png` });

  // Display and Forces (Ryan's "add the sliders"): the layout runs again with the new forces.
  await page.getByTestId('graph-tuning').click();
  await expect(page.getByTestId('graph-tuning-reset')).toBeDisabled();
  await page.getByTestId('graph-slider-linkDistance').fill('2.5');
  await page.getByTestId('graph-slider-linkThickness').fill('2');
  await expect(page.getByTestId('graph-slider-linkDistance')).toHaveAttribute(
    'aria-valuetext',
    '250%',
  );
  await expect(page.getByTestId('graph-tuning-reset')).toBeEnabled();
  await expect.poll(async () => (await graphOf(page)).settled, { timeout: 30_000 }).toBe(true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/graph-display-and-forces.png` });

  // Kept by the notebook (`graph.view`), so every device shows its graph alike.
  const keptView = async (): Promise<unknown> => {
    const stored = await storedSetting(page, 'graph.view');
    return typeof stored === 'string' ? (JSON.parse(stored) as unknown) : null;
  };
  await expect.poll(keptView).toMatchObject({
    unresolved: true,
    attachments: true,
    colourGroups: [{ query: 'Mars', colour: 1 }],
    tuning: { linkDistance: 2.5, linkThickness: 2, repelForce: 1 },
  });
  await page.reload();
  await expect(page.getByTestId('graph-unresolved')).toBeChecked();
  await expect(page.getByTestId('graph-attachments')).toBeChecked();
  await expect.poll(() => colourOf(page, mars!)).toBe(1);
  await page.getByTestId('graph-tuning').click();
  await expect(page.getByTestId('graph-slider-linkDistance')).toHaveValue('2.5');
  // Restore Defaults puts every slider back at 1, and keeps the rest.
  await page.getByTestId('graph-tuning-reset').click();
  await expect(page.getByTestId('graph-slider-linkDistance')).toHaveValue('1');
  await expect(page.getByTestId('graph-tuning-reset')).toBeDisabled();
  await expect.poll(keptView).toMatchObject({
    colourGroups: [{ query: 'Mars', colour: 1 }],
    tuning: { linkDistance: 1, linkThickness: 1 },
  });
  expect(errors).toEqual([]);
});
