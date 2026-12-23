// What a dialog or a menu looks like wherever it opens from, and where the focus goes after it.
import { expect, test, type Locator, type Page } from './fixtures';
import { visit } from './support/app';

test.use({
  analytics: { consent: 'yes' },
  seed: {
    name: 'Notes',
    folders: ['Reading'],
    schema: {
      status: { type: 'select', options: [{ value: 'To Read', colour: 'slate' }] },
    },
    notes: [
      { title: 'Dune', folder: 'Reading', markdown: '#book', properties: { status: 'To Read' } },
      { title: 'Shelf', markdown: 'See the shelf.\n\n![[Dune]]\n' },
    ],
  },
});

const titleSize = (dialog: Locator) =>
  dialog
    .getByRole('heading', { level: 2 })
    .evaluate((element) => getComputedStyle(element).fontSize);

/** Whether all of `element` is on screen: no part under an edge that cuts it, or off the window. */
const whole = (element: Locator) =>
  element.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const at = (x: number, y: number) => {
      const top = document.elementFromPoint(x, y);
      return top !== null && node.contains(top);
    };
    return (
      at(box.left + 3, box.top + 3) &&
      at(box.right - 3, box.top + 3) &&
      at(box.left + 3, box.bottom - 3) &&
      at(box.right - 3, box.bottom - 3)
    );
  });

async function escaped(page: Page, opener: Locator): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
}

test('a dialog’s title is one size on every page, and its opener has the focus again', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await visit(page, '/properties');
  const size = new Set<string>();
  for (const name of [/^Show 1 note with/, /^Delete status/, 'Edit Options…']) {
    const opener = page.getByRole('button', { name }).first();
    await opener.click();
    size.add(await titleSize(page.locator('dialog.confirm')));
    await escaped(page, opener);
  }
  await visit(page, '/settings/updates');
  const notices = page.getByTestId('open-source-notices');
  await notices.click();
  size.add(await titleSize(page.locator('dialog.confirm')));
  await escaped(page, notices);
  expect([...size]).toEqual(['16px']);

  await visit(page, '/settings/git-notebooks');
  const add = page.getByTestId('git-add-open');
  await add.click();
  await expect(page.getByRole('dialog', { name: 'Add Notebook' })).toBeVisible();
  await escaped(page, add);

  await visit(page, '/settings/plugins');
  const install = page.getByTestId('plugin-install-from-github');
  await install.click();
  await expect(page.getByRole('dialog', { name: 'Install from GitHub' })).toBeVisible();
  await escaped(page, install);

  await visit(page, '/settings/privacy');
  const forget = page.getByTestId('privacy-forget');
  await forget.click();
  await expect(page.getByTestId('privacy-forget-confirm-cancel')).toBeFocused();
  await escaped(page, forget);
});

test('Daily Notes’ Placeholder menu shows whole; the Settings list shows the page it is on', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await visit(page, '/settings/privacy/data');
  const current = page
    .getByRole('navigation', { name: 'Settings Sections' })
    .locator('[aria-current="page"]');
  await expect(current).toHaveText('Analytics Data');
  expect(await whole(current)).toBe(true);
  await visit(page, '/settings/appearance');
  await expect(current).toHaveText('Appearance');
  expect(await whole(current)).toBe(true);

  await visit(page, '/settings/journal');
  await page.getByTestId('template-placeholder').click();
  const menu = page.getByRole('menu', { name: 'Insert a Placeholder' });
  await expect(menu).toBeVisible();
  await expect.poll(() => whole(menu)).toBe(true);
});

test('an embed made outside Penmoss shows the note it names; the palette lists no empty symbol slot', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('tree', { name: 'Folders and notes' })
    .getByRole('link', { name: 'Shelf', exact: true })
    .click();
  await expect(page.getByTestId('embed')).toContainText('#book');
  await page.getByTestId('note-body').locator('.ProseMirror p').first().click();
  await page.keyboard.press('ControlOrMeta+KeyK');
  await page.keyboard.type('Toggle Symbol');
  const listed = page.getByTestId('palette').getByRole('option');
  await expect(listed.filter({ hasText: 'Toggle Symbol ★' })).toBeVisible();
  await expect(listed.filter({ hasText: 'Toggle Symbol 9' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // The source takes the focus the note had, and gives it back.
  await page.keyboard.press('ControlOrMeta+Shift+KeyM');
  await expect(page.getByTestId('note-markdown-body')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+Shift+KeyM');
  await expect(page.getByTestId('note-body').locator('.ProseMirror')).toBeFocused();
});
