import { expect, type Page, test } from './fixtures';
import { NEW_FOLDER } from './keys';
import { body, collectErrors, setPlugin, ULID } from './support/app';

// PEN-363 and PEN-373: a notebook's Templates folder, New Note from Template… and Insert
// Template… with Templater's cursor and questions, Extract to New Note…, Merge into Note…,
// Outgoing Links' Link, and Open Random Note.

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const PALETTE = 'ControlOrMeta+KeyK';

const treeOf = (page: Page) => page.getByRole('tree', { name: 'Folders and notes' });
const treeRow = (page: Page, name: string) =>
  treeOf(page).getByRole('treeitem', { name, exact: true });

async function newFolder(page: Page, name: string) {
  await page.keyboard.press(NEW_FOLDER);
  const input = page.getByRole('textbox', { name: 'New folder name' });
  await expect(input).toBeFocused();
  await input.fill(name);
  await input.press('Enter');
  await expect(treeRow(page, name)).toBeVisible();
}

/** A note from the New Note button, in the folder selected in the tree; its body typed line by line. */
async function newNote(page: Page, title: string, lines: readonly string[] = []): Promise<string> {
  await page
    .getByRole('button', { name: /^New Note/ })
    .first()
    .click();
  await expect(page).toHaveURL(ULID);
  await expect(page.getByTestId('note-title')).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  for (const [index, line] of lines.entries()) {
    if (index > 0) await page.keyboard.press('Enter');
    await page.keyboard.type(line);
  }
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  return ULID.exec(new URL(page.url()).pathname)![1]!;
}

async function runFromPalette(page: Page, title: string) {
  await page.keyboard.press(PALETTE);
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await expect(palette).toBeVisible();
  await page.keyboard.type(title);
  await palette
    .getByRole('option', { name: new RegExp(`^${title.replace('…', '')}`) })
    .first()
    .click();
}

async function openNote(page: Page, title: string) {
  await treeRow(page, title).click();
  await expect(page.getByTestId('note-title')).toHaveValue(title);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
}

test('templates: a Templates folder, New Note from Template and Insert Template with Templater (PEN-363)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await setPlugin(page, 'app.penmoss.templater', true);
  await page.goto('/');
  await expect(treeOf(page)).toBeVisible();
  await page.getByTestId('tree-root-drop').click();
  const folder = `Templates ${RUN}`;
  await newFolder(page, folder);
  await newNote(page, `Meeting {{date}} ${RUN}`, ['Agenda {{cursor}}', 'Owner: {{title}}']);
  await page.getByTestId('tree-root-drop').click();
  await newNote(page, `Standup ${RUN}`, ['Topic: {{prompt:Topic|Sync}}']);
  await treeRow(page, `Standup ${RUN}`).dragTo(treeRow(page, folder));
  await expect(treeRow(page, `Standup ${RUN}`)).toHaveAttribute('aria-level', '2');

  // No folder chosen yet: the picker offers to choose one, which opens Settings → Templates.
  await runFromPalette(page, 'New Note from Template…');
  const picker = page.getByTestId('template-picker');
  await expect(picker).toBeVisible();
  await picker.getByTestId('template-choose-folder').click();
  await expect(page).toHaveURL(/\/settings\/templates$/);
  const settings = page.getByTestId('templates-settings');
  await settings.getByTestId('templates-folder-choose').click();
  await page.keyboard.type(folder);
  await page.keyboard.press('Enter');
  await expect(settings.getByTestId('templates-folder-setting')).toContainText(folder);
  await expect(settings.getByTestId('template-placeholders')).toContainText('{{date}}');
  await test.info().attach('templates-settings', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  await page.goBack();
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');

  // New Note from Template: named by its title's placeholder, the caret where {{cursor}} was.
  await runFromPalette(page, 'New Note from Template…');
  await expect(picker.getByTestId('template-option')).toHaveCount(2);
  await page.keyboard.type('meeting');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(ULID);
  await expect(page.getByTestId('note-title')).toHaveValue(
    new RegExp(`^Meeting \\d{4}-\\d{2}-\\d{2} ${RUN}$`),
  );
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await expect(body(page)).toBeFocused();
  await page.keyboard.type('budget');
  await expect(body(page)).toContainText('Agenda budget');
  await expect(body(page)).toContainText(new RegExp(`Owner: Meeting \\d{4}-\\d{2}-\\d{2} ${RUN}`));

  // Insert Template: Templater's question first, then the template at the caret.
  await page.keyboard.press('Enter');
  await runFromPalette(page, 'Insert Template…');
  await page.keyboard.type('standup');
  await page.keyboard.press('Enter');
  const questions = page.getByTestId('template-questions');
  await expect(questions).toBeVisible();
  await expect(questions.getByTestId('template-question')).toHaveValue('Sync');
  await questions.getByTestId('template-question').fill('Launch');
  await questions.getByTestId('template-questions-done').click();
  await expect(questions).toBeHidden();
  await expect(body(page)).toContainText('Topic: Launch');
  expect(errors).toEqual([]);
});

test('Folder Templates in Settings → Templates: New Note in the folder, or one inside it, starts from its template (PEN-363)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.goto('/');
  await expect(treeOf(page)).toBeVisible();
  await page.getByTestId('tree-root-drop').click();
  const templates = `Folder Templates ${RUN}`;
  await newFolder(page, templates);
  await newNote(page, `Weekly {{date}} ${RUN}`, ['Wins this week']);
  await page.getByTestId('tree-root-drop').click();
  const work = `Work ${RUN}`;
  await newFolder(page, work);
  await treeRow(page, work).click();
  const inner = `Inner ${RUN}`;
  await newFolder(page, inner);
  await expect(treeRow(page, inner)).toHaveAttribute('aria-level', '2');

  await page.goto('/settings/templates');
  const settings = page.getByTestId('templates-settings');
  await settings.getByTestId('templates-folder-choose').click();
  await page.keyboard.type(templates);
  await page.keyboard.press('Enter');
  await expect(settings.getByTestId('templates-folder-setting')).toContainText(templates);

  // Add Folder Template…: a folder, then a template; a row for it, with Remove.
  const table = settings.getByTestId('folder-templates');
  await expect(table.getByTestId('folder-template')).toHaveCount(0);
  await table.getByTestId('folder-template-add').click();
  await page.keyboard.type(work);
  await page.keyboard.press('Enter');
  const picker = page.getByTestId('template-picker');
  await expect(picker).toBeVisible();
  await expect(page.getByRole('dialog', { name: `Template for “${work}”` })).toBeVisible();
  await page.keyboard.type('weekly');
  await page.keyboard.press('Enter');
  await expect(picker).toBeHidden();
  const row = table.getByTestId('folder-template');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(work);
  await expect(row).toContainText(`Starts from “Weekly {{date}} ${RUN}”`);
  await test.info().attach('folder-templates', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });

  // New Note in the folder inside it starts from the template, named by its title.
  await page.goto('/');
  await treeRow(page, inner).click();
  await page
    .getByRole('button', { name: /^New Note/ })
    .first()
    .click();
  await expect(page).toHaveURL(ULID);
  await expect(page.getByTestId('note-title')).toHaveValue(
    new RegExp(`^Weekly \\d{4}-\\d{2}-\\d{2} ${RUN}$`),
  );
  await expect(body(page)).toContainText('Wins this week');
  await expect(treeOf(page).getByRole('treeitem', { name: /^Weekly \d{4}/ })).toHaveAttribute(
    'aria-level',
    '3',
  );

  // Remove takes the row away.
  await page.goto('/settings/templates');
  await row.getByTestId('folder-template-remove').click();
  await expect(row).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Note Composer: Extract to New Note and Merge into Note (PEN-373)', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.goto('/');
  await expect(treeOf(page)).toBeVisible();
  await page.getByTestId('tree-root-drop').click();
  const source = `Source ${RUN}`;
  await newNote(page, source, ['Intro line', '## Garden', 'Plant tomatoes']);

  // The caret under a heading: its section goes to a new note, a link left behind.
  await body(page).getByText('Plant tomatoes').click();
  await runFromPalette(page, 'Extract to New Note…');
  const dialog = page.getByTestId('extract-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('extract-title')).toHaveValue('Garden');
  await dialog.getByTestId('extract-title').fill(`Garden ${RUN}`);
  await dialog.getByTestId('extract-submit').click();
  await expect(page.getByTestId('extract-done')).toBeVisible();
  await expect(body(page).locator('a.pm-wikilink')).toHaveText([`Garden ${RUN}`]);
  await expect(body(page)).not.toContainText('Plant tomatoes');
  await expect(treeRow(page, `Garden ${RUN}`)).toBeVisible();

  // Merge the source into the extracted note: at its end, the link pointed at it, Trash.
  await runFromPalette(page, 'Merge into Note…');
  const mergePicker = page.getByTestId('merge-picker');
  await expect(mergePicker).toBeVisible();
  await page.keyboard.type(`Garden ${RUN}`);
  await page.keyboard.press('Enter');
  const merge = page.getByTestId('merge-dialog');
  await expect(merge).toBeVisible();
  await merge.getByTestId('merge-submit').click();
  await expect(page.getByTestId('merge-done')).toBeVisible();
  await expect(page.getByTestId('note-title')).toHaveValue(`Garden ${RUN}`);
  await expect(body(page)).toContainText('Plant tomatoes');
  await expect(body(page)).toContainText('Intro line');
  await expect(treeRow(page, source)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Outgoing Links in the Links tab, with Link and Create; Open Random Note (PEN-373)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.goto('/');
  await expect(treeOf(page)).toBeVisible();
  await page.getByTestId('tree-root-drop').click();
  const target = `Roadmap ${RUN}`;
  await newNote(page, target, ['The plan.']);
  await page.getByTestId('tree-root-drop').click();
  const writing = `Weekly ${RUN}`;
  await newNote(page, writing, [`See roadmap ${RUN} and [[Missing ${RUN}]] soon.`]);

  await page.getByTestId('note-tab-backlinks').click();
  const panel = page.getByRole('complementary', { name: 'Links' });
  const outgoing = panel.getByTestId('outgoing-links');
  await expect(outgoing.getByTestId('outgoing-linked')).toContainText(`Missing ${RUN}`);
  await expect(outgoing.getByTestId('outgoing-linked')).toContainText('Not Created');
  const unlinked = outgoing.getByTestId('outgoing-unlinked');
  await expect(unlinked).toContainText(target);
  await unlinked.getByRole('button', { name: `Link ${target}` }).click();
  await expect(page.getByTestId('links-linked')).toBeVisible();
  await expect(body(page).locator('a.pm-wikilink').first()).toHaveText(`roadmap ${RUN}`);
  await expect(outgoing.getByTestId('outgoing-linked')).toContainText(target);
  await expect(
    outgoing.getByText('This note names no other notes without linking them.'),
  ).toBeVisible();

  // Create makes the missing note, the link pointed at it, and opens it.
  await outgoing.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByTestId('note-title')).toHaveValue(`Missing ${RUN}`);
  await openNote(page, writing);
  await expect(body(page).locator('a.pm-wikilink')).toHaveCount(2);
  await expect(
    body(page).locator('a.pm-wikilink.is-missing, a.pm-wikilink.pm-unresolved'),
  ).toHaveCount(0);

  // Open Random Note: another note than the one open.
  await runFromPalette(page, 'Open Random Note');
  await expect(page.getByTestId('note-title')).not.toHaveValue(writing);
  expect(errors).toEqual([]);
});
