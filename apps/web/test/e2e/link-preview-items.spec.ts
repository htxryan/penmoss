/**
 * PEN-369: a link to a page previews the page in its plugin's viewer (Ryan, 18 Dec 2026). A base
 * is no link target (PEN-27), so none comes up in a preview.
 */
import { expect, type Page, seeded, test } from './fixtures';
import { LINE_END } from './keys';
import { body, collectErrors } from './support/app';

const SHOTS = process.env['PENMOSS_EVIDENCE'];

test.use({
  seed: {
    folders: ['Garden'],
    notes: [
      {
        title: 'Garden Dashboard',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: { ext: 'page', files: { 'index.html': '<h1>Harvest</h1><p>Beans: 4 kg</p>' } },
      },
      { title: 'Shelf', markdown: 'The shelf.' },
    ],
  },
});

/** Types a wikilink to `title` and picks it from the completion. */
async function linkTo(page: Page, title: string) {
  const menu = page.getByTestId('link-menu');
  await page.keyboard.type(`[[${title}`);
  await expect(menu.getByRole('option').first()).toContainText(title);
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
}

/** Shows `link`'s preview: ⌘ (Ctrl elsewhere) held as the pointer comes onto it. */
async function previewOf(page: Page, name: string) {
  await page.mouse.move(10, 10);
  await expect(page.getByTestId('link-preview')).toHaveCount(0);
  await page.keyboard.down('ControlOrMeta');
  await body(page).locator('a.pm-wikilink', { hasText: name }).hover();
  await expect(page.getByTestId('link-preview')).toBeVisible();
  await page.keyboard.up('ControlOrMeta');
  return page.getByTestId('link-preview');
}

test('a page previews in its viewer', async ({ page, notebook }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const { noteIds } = seeded(notebook);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/notes/${noteIds.at(-1)!}`);
  await body(page).locator('p').first().click({ timeout: 30_000 });
  await page.keyboard.press(LINE_END);
  await page.keyboard.type(' The ');
  await linkTo(page, 'Garden Dashboard');
  await page.keyboard.type(' page.');
  await expect(body(page).locator('a.pm-wikilink[data-state="resolved"]')).toHaveCount(1);

  const shown = await previewOf(page, 'Garden Dashboard');
  await expect(shown.getByTestId('link-preview-title')).toHaveText('Garden Dashboard');
  const viewer = page.frameLocator('[data-testid="link-preview-frame"]');
  const inner = viewer.frameLocator('[data-testid="page-frame"] >> nth=-1');
  await expect(inner.getByRole('heading', { name: 'Harvest' })).toBeVisible({ timeout: 15_000 });
  await expect(inner.getByText('Beans: 4 kg')).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/link-preview-page.png` });

  // Open shows the page itself, and the preview goes.
  await shown.getByTestId('link-preview-open').click();
  await expect(page.getByTestId('link-preview')).toHaveCount(0);
  await expect(page).toHaveURL(`/notes/${noteIds[0]!}`);
  expect(errors).toEqual([]);
});
