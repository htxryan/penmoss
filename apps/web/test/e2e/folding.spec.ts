import { expect, test } from './fixtures';
import { FOLD, UNFOLD } from './keys';
import { body, collectErrors, holdForProof, newNote } from './support/app';

// PEN-361: folding headings and list items by their chevrons, the keys and the note's menu;
// folds stay on this device across reloads and never change the note.

const TAG = `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test('PEN-361: fold a heading and a list item, and they stay folded after a reload', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await newNote(page, `Fold ${TAG}`, '## Beds');
  const editor = body(page);
  const type = (text: string) => page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await type('North bed');
  await page.keyboard.press('Enter');
  await type('- Tomatoes');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await type('Sungold');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await type('Beans');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await type('## Water');
  await page.keyboard.press('Enter');
  await type('Twice a week');

  // The item's chevron shows on hover and folds its nested list.
  const tomatoes = editor.locator('li', { hasText: 'Tomatoes' }).first();
  await tomatoes.locator('p').first().hover();
  const itemChevron = tomatoes.locator('.pm-fold-toggle').first();
  await expect(itemChevron).toHaveAttribute('aria-label', 'Fold Item');
  await itemChevron.click();
  await expect(editor.getByText('Sungold')).toBeHidden();
  await expect(tomatoes.locator('.pm-fold-ellipsis')).toBeVisible();

  // The heading's chevron folds its section, up to the next heading.
  await editor.locator('h2', { hasText: 'Beds' }).hover();
  await editor.locator('h2', { hasText: 'Beds' }).locator('.pm-fold-toggle').click();
  await expect(editor.getByText('North bed')).toBeHidden();
  await expect(editor.getByText('Twice a week')).toBeVisible();
  await holdForProof(page, 800);

  // After a reload, both are still folded.
  await page.reload();
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await expect(body(page).getByText('North bed')).toBeHidden();
  await expect(body(page).getByText('Twice a week')).toBeVisible();

  // The ellipsis unfolds; the item inside is still folded.
  await body(page).locator('h2', { hasText: 'Beds' }).locator('.pm-fold-ellipsis').click();
  await expect(body(page).getByText('North bed')).toBeVisible();
  await expect(body(page).getByText('Sungold')).toBeHidden();
  expect(errors).toEqual([]);
});

test('PEN-361: a chevron folds on a note just opened, before its text has focus', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await newNote(page, `Fold Unfocused ${TAG}`, '## Chapter 1');
  await page.keyboard.press('Enter');
  await page.keyboard.type('First pages');
  await page.keyboard.press('Enter');
  await page.keyboard.type('## Chapter 2');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Later pages');

  // Opened afresh, the text has no focus: the chevron still takes the click (it fell through
  // to the page while the blocks were contained).
  await page.reload();
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  const heading = body(page).locator('h2', { hasText: 'Chapter 2' });
  await heading.hover();
  await heading.locator('.pm-fold-toggle').click();
  await expect(body(page).getByText('Later pages')).toBeHidden();
  await expect(body(page).getByText('First pages')).toBeVisible();
  expect(errors).toEqual([]);
});

test('PEN-361: Fold, Unfold, Fold All and Unfold All from the keys and the note menu', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await newNote(page, `Fold Keys ${TAG}`, '# Plan');
  const editor = body(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Intro');
  await page.keyboard.press('Enter');
  await page.keyboard.type('## Detail');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Deep text');

  // ⌘⌥[ folds the section around the caret, and the caret stays in sight on the heading.
  await page.keyboard.press(FOLD);
  await expect(editor.getByText('Deep text')).toBeHidden();
  await page.keyboard.press(FOLD);
  await expect(editor.getByText('Intro')).toBeHidden();
  await page.keyboard.press(UNFOLD);
  await expect(editor.getByText('Intro')).toBeVisible();
  await expect(editor.getByText('Deep text')).toBeHidden();

  // The note's ⋯ menu: Unfold All, then Fold All.
  await page.getByTestId('note-menu').click();
  await page.getByRole('menuitem', { name: 'Unfold All', exact: true }).click();
  await expect(editor.getByText('Deep text')).toBeVisible();
  await page.getByTestId('note-menu').click();
  await page.getByRole('menuitem', { name: 'Fold All', exact: true }).click();
  await expect(editor.getByText('Intro')).toBeHidden();
  await expect(editor.getByText('Plan')).toBeVisible();
  expect(errors).toEqual([]);
});
