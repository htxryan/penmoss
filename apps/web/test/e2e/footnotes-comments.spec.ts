import { expect, test, type Page } from './fixtures';
import { HIDDEN_COMMENT, LINE_END } from './keys';
import { noteAction } from './note-menu';
import { body, collectErrors, holdForProof, newNote } from './support/app';

// PEN-362: footnotes, typed as `[^` from the menu or `^[text]` inline, numbered as they are
// drawn, and listed in the note panel's Footnotes tab. PEN-366: `%%hidden comments%%`, kept in
// the note's markdown and shown dimmed in the editor.

const SHOTS = process.env['PENMOSS_EVIDENCE'];
const TAG = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Runs a command from the palette, with the caret where it is. */
async function runCommand(page: Page, name: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await expect(palette).toBeVisible();
  await palette.getByRole('combobox', { name: 'Command Palette' }).fill(name);
  await expect(palette.getByRole('option').first()).toContainText(name);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
}

/** Whether the caret is inside the element `selector` matches in the note. */
const caretIn = (page: Page, selector: string) =>
  body(page).evaluate((root, wanted) => {
    const node = document.getSelection()?.anchorNode;
    const element = node instanceof Element ? node : (node?.parentElement ?? null);
    return Boolean(element?.closest(wanted) && root.contains(element));
  }, selector);

test('PEN-362: footnotes from the [^ menu and ^[…], numbered, listed and kept in the markdown', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await newNote(page, `Footnotes ${TAG}`, 'Tomatoes need sun');
  const editor = body(page);

  // `[^` offers New Footnote: the reference here, its definition at the end, the caret in it.
  await page.keyboard.type('[^');
  const menu = page.getByTestId('footnote-menu');
  await expect(menu.getByRole('option').first()).toContainText('New Footnote');
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  const reference = editor.locator('sup.pm-footnote-ref').first();
  await expect(reference).toHaveText('1');
  const definition = editor.locator('.pm-footnote-def');
  await expect(definition.locator('.pm-footnote-number')).toHaveText('1.');
  expect(await caretIn(page, '.pm-footnote-def')).toBe(true);
  await page.keyboard.type('Six hours a day.');

  // Back in the text, an inline footnote typed in full is the second.
  await editor.locator('p', { hasText: 'Tomatoes need sun' }).click();
  await page.keyboard.press(LINE_END);
  await page.keyboard.type(' and water^[Daily in July]');
  const inline = editor.locator('.pm-inline-footnote');
  await expect(inline).toHaveText('2');

  // The Footnotes tab lists both in number order; a click goes to the first's definition.
  await page.getByTestId('note-tab-footnotes').click();
  const panel = page.getByRole('complementary', { name: 'Footnotes' });
  const rows = panel.locator('.fn-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('1Six hours a day.');
  await expect(rows.nth(1)).toContainText('2Daily in July');
  await expect(rows.nth(1).locator('.fn-label')).toHaveText('Inline');
  await editor.locator('p', { hasText: 'Tomatoes need sun' }).click();
  await rows.nth(0).click();
  await expect.poll(() => caretIn(page, '.pm-footnote-def')).toBe(true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/footnotes-tab.png` });

  await holdForProof(page, 600);

  // The markdown is Obsidian's and GitHub's.
  await noteAction(page, 'toggle-markdown');
  const source = page.getByTestId('note-markdown');
  await expect(source).toContainText('Tomatoes need sun[^1] and water^[Daily in July]');
  await expect(source).toContainText('[^1]:');
  expect(errors).toEqual([]);
});

test('PEN-362: the Footnotes tab says how to add one, and Insert Footnote adds the next', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await newNote(page, `No footnotes ${TAG}`, 'Plain text');
  await page.getByTestId('note-tab-footnotes').click();
  const panel = page.getByRole('complementary', { name: 'Footnotes' });
  await expect(panel.getByText('No footnotes yet.')).toBeVisible();

  await body(page).locator('p', { hasText: 'Plain text' }).click();
  await page.keyboard.press(LINE_END);
  await runCommand(page, 'Insert Footnote');
  await expect(body(page).locator('sup.pm-footnote-ref')).toHaveText('1');
  await page.keyboard.type('From the command.');
  await expect(panel.locator('.fn-row')).toHaveCount(1);
  await expect(panel.locator('.fn-row')).toContainText('From the command.');
  expect(errors).toEqual([]);
});

test('PEN-366: %%hidden comments%% typed inline, toggled on a selection, kept in the markdown', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await newNote(page, `Comments ${TAG}`, 'Shown %%only for me%%');
  const editor = body(page);
  const comment = editor.locator('.pm-hidden-comment');
  await expect(comment).toHaveCount(1);
  await expect(comment).toContainText('only for me');

  // Toggle Hidden Comment on a selected word hides it.
  await page.keyboard.press('Enter');
  await page.keyboard.type('Keep this draft line');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  // ⌘⌥/ (⌘K with a selection is Link).
  await page.keyboard.press(HIDDEN_COMMENT);
  await expect(comment).toHaveCount(2);
  await expect(comment.nth(1)).toContainText('line');

  // A block comment: `%%` and Enter on an empty line.
  await page.keyboard.press(LINE_END);
  await page.keyboard.press('Enter');
  await page.keyboard.type('%%');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Block of private notes');
  await expect(editor.locator('pre[data-comment-block]')).toContainText('Block of private notes');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/hidden-comments.png` });
  await holdForProof(page, 600);

  await noteAction(page, 'toggle-markdown');
  const source = page.getByTestId('note-markdown');
  await expect(source).toContainText('Shown %%only for me%%');
  await expect(source).toContainText('Keep this draft %%line%%');
  await expect(source).toContainText(/%%\s+Block of private notes\s+%%/);
  expect(errors).toEqual([]);
});
