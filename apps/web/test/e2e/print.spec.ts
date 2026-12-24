import { expect, test } from './fixtures';
import { body, collectErrors, newNote } from './support/app';

// A2054: what is open prints alone, on as many pages as it takes, in the light colours. Printing
// itself is the browser's: this shows the page as paper has it, and counts a PDF's pages.

test('a long note prints whole and alone, in light colours from dark mode', async ({ page }) => {
  const errors = collectErrors(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await newNote(page, `Paper ${Date.now().toString(36)}`, 'First line');
  for (let i = 2; i <= 70; i++) {
    await page.keyboard.press('Enter');
    await page.keyboard.insertText(`Line ${i}`);
  }
  await expect(body(page)).toContainText('Line 70');
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');

  await page.emulateMedia({ media: 'print', colorScheme: 'dark' });
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
  await expect(page.getByTestId('note-title')).toBeVisible();
  for (const chrome of ['.sidebar', '.tab-strip', '.note-rail', '.status-bar']) {
    await expect(page.locator(chrome)).toBeHidden();
  }
  // Nothing scrolls: the page is as tall as the note.
  const heights = await page.evaluate(() => ({
    page: document.documentElement.scrollHeight,
    note: document.querySelector('.ProseMirror')!.getBoundingClientRect().height,
  }));
  expect(heights.note).toBeGreaterThan(1500);
  expect(heights.page).toBeGreaterThanOrEqual(Math.floor(heights.note));
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');

  await page.emulateMedia({ media: null, colorScheme: 'dark' });
  const pdf = (await page.pdf({ format: 'Letter' })).toString('latin1');
  expect(pdf.match(/\/Type\s*\/Page\b/g)!.length).toBeGreaterThan(1);
  await expect(page.locator('.sidebar')).toBeVisible();
  expect(errors).toEqual([]);
});
