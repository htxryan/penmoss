/**
 * Comments on a page (PEN-297 T8, PEN-334), on the web and the Mac: Add Page Comment for the
 * page as a whole, and Comment on an Element, picked on the page. The Comments panel names each
 * thread's place ("Element: “Rain This Week”") and outlines its element when chosen. A page has
 * no Source since PEN-334, so no lines to comment on.
 */
import { expect, type Page, test } from './fixtures';
import { collectErrors } from './support/app';

// A page's own script, its functions at the end (as a script may have them).
const APP = [
  'const days = 5;',
  'const city = "Austin";',
  'fetchForecast(city, days);',
  'draw();',
  'function fetchForecast() {}',
  'function draw() {}',
];

test.use({
  seed: {
    folders: ['Weather'],
    notes: [
      {
        title: 'Rain Board',
        folder: 'Weather',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html':
              '<main>\n  <h1>Rain This Week</h1>\n  <ul id="days"><li>Mon</li><li>Tue</li></ul>\n</main>\n<script src="app.js"></script>\n',
            'app.js': `${APP.join('\n')}\n`,
          },
        },
      },
    ],
  },
});

const tree = (page: Page) => page.getByRole('tree', { name: 'Folders and notes' });
const row = (page: Page, name: string) => tree(page).getByRole('treeitem', { name, exact: true });
const viewer = (page: Page) => page.frameLocator('[data-testid="plugin-frame"]');
const preview = (page: Page) => viewer(page).frameLocator('[data-testid="page-frame"] >> nth=-1');
const panel = (page: Page) => page.getByTestId('comments-panel');

async function openPage(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(row(page, 'Weather')).toBeVisible({ timeout: 30_000 });
  if ((await row(page, 'Rain Board').count()) === 0) await row(page, 'Weather').click();
  await row(page, 'Rain Board').click();
  await expect(preview(page).getByRole('heading', { name: 'Rain This Week' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(viewer(page).locator('body[data-ready="yes"]')).toHaveCount(1);
  await expect(viewer(page).getByTestId('page-comment-element')).toBeVisible();
}

/** Writes a comment in the panel's new thread and sends it. */
async function send(page: Page, body: string) {
  await panel(page).getByTestId('comment-new').fill(body);
  await panel(page).getByTestId('comment-new-send').click();
}

test('Add Page Comment writes a thread on the page as a whole', async ({ page }) => {
  const errors = collectErrors(page);
  await openPage(page);
  await page.getByTestId('note-tab-comments').click();
  await expect(panel(page).getByText('No open comments. Add one on the whole page')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Add Page Comment' }).click();
  await expect(panel(page).getByTestId('comment-note-draft')).toContainText('The page as a whole');
  await send(page, 'Make it bluer.');
  await expect(panel(page).getByTestId('comment-note-level')).toHaveText('The page as a whole');
  expect(errors).toEqual([]);
});

test('Comment on an Element picks one on the preview and outlines it when shown', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openPage(page);
  await viewer(page).getByTestId('page-comment-element').click();
  await expect(viewer(page).getByTestId('page-picking')).toBeVisible();
  // Esc stops; nothing is written.
  await page.keyboard.press('Escape');
  await expect(viewer(page).getByTestId('page-comment-element')).toHaveText(
    'Comment on an Element',
  );

  await viewer(page).getByTestId('page-comment-element').click();
  await expect(viewer(page).getByTestId('page-picking')).toBeVisible();
  const heading = preview(page).getByRole('heading', { name: 'Rain This Week' });
  await heading.hover();
  await expect(preview(page).locator('[data-penmoss="outline"]')).toHaveCount(1);
  await heading.click();
  const draft = panel(page).getByTestId('comment-item-draft');
  await expect(draft).toContainText('Element: “Rain This Week”');
  await send(page, 'Make it bigger.');
  await expect(panel(page).getByTestId('comment-place')).toHaveText('Element: “Rain This Week”');
  // The heading is still a heading: the click picked it and went no further.
  await expect(heading).toBeVisible();
  await expect(preview(page).locator('[data-penmoss="outline"]')).toHaveCount(0);

  await panel(page).getByTestId('comment-place').click();
  await expect(preview(page).locator('[data-penmoss="outline"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('an element whose tag the source has twice is still that element, never the whole page', async ({
  page,
}) => {
  await openPage(page);
  await viewer(page).getByTestId('page-comment-element').click();
  await expect(viewer(page).getByTestId('page-picking')).toBeVisible();
  await preview(page).getByRole('listitem').filter({ hasText: 'Tue' }).click();
  await expect(panel(page).getByTestId('comment-item-draft')).toContainText('Element: “Tue”');
  await send(page, 'Show the date too.');
  await expect(panel(page).getByTestId('comment-place')).toHaveText('Element: “Tue”');
  await expect(panel(page).getByTestId('comment-note-level')).toHaveCount(0);
  await panel(page).getByTestId('comment-place').click();
  await expect(preview(page).locator('[data-penmoss="outline"]')).toHaveCount(1);
});
