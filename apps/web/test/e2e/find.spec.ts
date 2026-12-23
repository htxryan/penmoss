import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { DOC_END, FIND, FIND_NEXT, FIND_PREVIOUS, FIND_REPLACE } from './keys';
import { body, collectErrors, holdForProof, newNote } from './support/app';

// PEN-360: Find and Replace in the open note, from the keyboard and the bar's buttons, in the
// editor and in the Markdown source.

const TAG = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A note with four tomatoes: one capitalised, one inside a longer word, one after bold. */
async function tomatoNote(page: Page, title: string) {
  await page.goto('/');
  await newNote(page, `${title} ${TAG}`, 'Plant the tomato in May.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Tomato likes sun; tomato soup later.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('**bold** tomatoes');
  return body(page);
}

test('PEN-360: find marks every match and steps through them, with Match Case and Whole Word', async ({
  page,
}) => {
  const errors = collectErrors(page);
  const editor = await tomatoNote(page, 'Find');

  // ⌘F opens the bar with its field focused; every match is marked and one is current.
  await page.keyboard.press(FIND);
  const bar = page.getByTestId('find-bar');
  await expect(bar).toBeVisible();
  const field = page.getByTestId('find-query');
  await expect(field).toBeFocused();
  // The bar sits above the note and its panel, never over them.
  const barBox = (await bar.boundingBox())!;
  const columns = (await page.locator('.note-columns').boundingBox())!;
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(columns.y + 1);
  await field.fill('tomato');
  await expect(page.getByTestId('find-count')).toHaveText(/^\d of 4$/);
  await expect(editor.locator('.pm-find-match')).toHaveCount(4);
  await expect(editor.locator('.pm-find-current')).toHaveCount(1);
  await holdForProof(page, 800);

  // Enter, Shift+Enter, the buttons and ⌘G step through them, wrapping.
  await field.press('Enter');
  const first = await page.getByTestId('find-count').textContent();
  await field.press('Shift+Enter');
  await page.getByTestId('find-next').click();
  await expect(page.getByTestId('find-count')).toHaveText(first!);
  await page.keyboard.press(FIND_NEXT);
  await page.keyboard.press(FIND_PREVIOUS);
  await expect(page.getByTestId('find-count')).toHaveText(first!);

  // Match Case and Whole Word, from Find Options.
  await page.getByTestId('find-options').click();
  await page.getByTestId('find-option-matchCase').click();
  await expect(page.getByTestId('find-count')).toHaveText(/of 3$/);
  await page.getByTestId('find-options').click();
  await page.getByTestId('find-option-wholeWord').click();
  await expect(page.getByTestId('find-count')).toHaveText(/of 2$/);
  await page.getByTestId('find-options').click();
  await page.getByTestId('find-option-wholeWord').click();
  await page.getByTestId('find-options').click();
  await page.getByTestId('find-option-matchCase').click();
  await expect(page.getByTestId('find-count')).toHaveText(/of 4$/);
  expect(errors).toEqual([]);
});

test('find scrolls the note to a match out of sight, and finds a link by its title', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await newNote(page, `Find Far ${TAG}`, 'The first marrow.');
  for (let line = 0; line < 40; line += 1) await page.keyboard.press('Enter');
  await page.keyboard.type('The last marrow, by [[Bean Rows]] here');
  const editor = body(page);
  await page.keyboard.press(FIND);
  const field = page.getByTestId('find-query');
  const current = editor.locator('.pm-find-current');

  // The bar keeps the focus as it goes from one end of the note to the other and back.
  await field.fill('first marrow');
  await expect(current).toBeInViewport();
  await field.fill('last marrow');
  await expect(current).toBeInViewport();
  await field.fill('marrow');
  await expect(page.getByTestId('find-count')).toHaveText(/of 2$/);
  for (let step = 0; step < 3; step += 1) {
    await field.press('Enter');
    await expect(current).toBeInViewport();
    await expect(field).toBeFocused();
  }

  // A link is found by the words it shows, and Replace has nothing of the note's to change.
  await field.fill('bean');
  await expect(page.getByTestId('find-count')).toHaveText('1 of 1');
  await expect(current).toHaveText('Bean Rows');
  await expect(current).toBeInViewport();
  await page.keyboard.press(FIND_REPLACE);
  await expect(page.getByTestId('find-replace-all')).toBeDisabled();
  expect(errors).toEqual([]);
});

test('PEN-360: replace and replace all change the note, in one undo step', async ({ page }) => {
  const errors = collectErrors(page);
  const editor = await tomatoNote(page, 'Replace');
  await page.keyboard.press(FIND);
  const field = page.getByTestId('find-query');
  await field.fill('tomato');
  await expect(page.getByTestId('find-count')).toHaveText(/of 4$/);

  // ⌘⌥F shows Replace. Replace changes the current match; Replace All the rest, in one undo step.
  await page.keyboard.press(FIND_REPLACE);
  const replacement = page.getByTestId('find-replacement');
  await expect(replacement).toBeFocused();
  await replacement.fill('pepper');
  await page.getByTestId('find-replace').click();
  await expect(page.getByTestId('find-count')).toHaveText(/of 3$/);
  // Replace All… asks first, naming how many; Cancel changes nothing.
  await page.getByTestId('find-replace-all').click();
  const confirm = page.getByTestId('find-replace-all-confirm');
  await expect(confirm.getByRole('heading')).toHaveText('Replace All 3 Matches?');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByTestId('find-count')).toHaveText(/of 3$/);
  await page.getByTestId('find-replace-all').click();
  await holdForProof(page, 600);
  await confirm.getByRole('button', { name: 'Replace All' }).click();
  await expect(page.getByTestId('find-count')).toHaveText('No Matches');
  // The buttons are now disabled; focus is back in the replacement, inside the bar.
  await expect(replacement).toBeFocused();
  await expect(editor).toContainText('Plant the pepper in May.');
  await expect(editor).toContainText('pepper likes sun; pepper soup later.');
  await expect(editor).toContainText('bold pepperes');
  await expect(editor.locator('strong')).toHaveText('bold');
  await holdForProof(page, 800);

  // An invalid pattern says so.
  await page.getByTestId('find-options').click();
  await page.getByTestId('find-option-regex').click();
  await field.fill('(');
  await expect(page.getByTestId('find-count')).toHaveText('Not a Valid Pattern');
  await field.fill('pe(p+)er');
  await replacement.fill('pa$1er');
  // ⌘↩ asks too; Return answers Replace All.
  await replacement.press('ControlOrMeta+Enter');
  await expect(confirm).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(editor).toContainText('Plant the papper in May.');

  // Esc closes the bar from any of its controls and clears the marks; the editor has the caret.
  await page.getByTestId('find-options').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('find-bar')).toBeHidden();
  await expect(editor.locator('.pm-find-match')).toHaveCount(0);
  await expect(editor).toBeFocused();
  // Undo takes back Replace All in one step.
  await page.keyboard.press('ControlOrMeta+KeyZ');
  await expect(editor).toContainText('Plant the pepper in May.');
  expect(errors).toEqual([]);
});

test('PEN-360: find opens with the selection, and goes into a folded heading', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await newNote(page, `Find Fold ${TAG}`, '## Garden');
  const editor = body(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('the hidden word is here');
  await page.keyboard.press(DOC_END);
  // Fold the heading by its chevron.
  await editor.locator('h2').hover();
  await editor.locator('h2 .pm-fold-toggle').click();
  await expect(editor.getByText('the hidden word is here')).toBeHidden();
  // Select "Garden" and find it: the field starts with it.
  await editor.locator('h2').click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  // The editor takes the selection from the page's selectionchange, a task later.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
  await page.keyboard.press(FIND);
  await expect(page.getByTestId('find-query')).toHaveValue('Garden');
  await page.getByTestId('find-query').fill('hidden');
  await expect(page.getByTestId('find-count')).toHaveText('1 of 1');
  // Going to it opened the fold.
  await expect(editor.getByText('the hidden word is here')).toBeVisible();
  expect(errors).toEqual([]);
});

test('PEN-360: find and replace in the Markdown source', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await newNote(page, `Find Source ${TAG}`, 'one fish, two fish');
  await page.keyboard.press('ControlOrMeta+Shift+KeyM');
  const source = page.getByTestId('note-markdown-body');
  await expect(source).toContainText('one fish, two fish');
  await page.keyboard.press(FIND_REPLACE);
  await page.getByTestId('find-query').fill('fish');
  await expect(page.getByTestId('find-count')).toHaveText('1 of 2');
  await page.getByTestId('find-replacement').fill('cat');
  await page.getByTestId('find-replace-all').click();
  await page
    .getByTestId('find-replace-all-confirm')
    .getByRole('button', { name: 'Replace All' })
    .click();
  await expect(source).toContainText('one cat, two cat');
  await page.getByTestId('find-close').click();
  // The note itself changed.
  await page.keyboard.press('ControlOrMeta+Shift+KeyM');
  await expect(body(page)).toContainText('one cat, two cat');
  expect(errors).toEqual([]);
});
