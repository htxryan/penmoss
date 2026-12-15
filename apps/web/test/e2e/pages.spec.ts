/**
 * Pages on the Mac and the web (PEN-297 T6, PEN-334): a page shows itself alone, with no views
 * bar and no source; the strip under it lists its errors; a desktop-wide page is scaled to fit;
 * and a page keeps its own data in the page without opening again as it saves it.
 */
import { expect, type Page, test } from './fixtures';
import { collectErrors } from './support/app';

test.use({
  seed: {
    folders: ['Garden'],
    notes: [
      {
        title: 'Garden Dashboard',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html':
              '<link rel="stylesheet" href="style.css"><h1>Harvest</h1><p><a href="#end">Jump to end</a></p><div style="height:3000px"></div><p id="end">The End</p><script src="app.js"></script>',
            'style.css': 'h1 { color: green; }',
            'app.js': 'document.title = "Garden";',
          },
        },
      },
      {
        title: 'Broken Counter',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html': '<h1>Counter</h1><script src="app.js"></script>',
            'app.js': 'notDefined();',
          },
        },
      },
      {
        title: 'Seed Links',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html':
              '<h1>Seeds</h1><p><a href="https://example.com/seeds">Seed catalogue</a></p>',
          },
        },
      },
      {
        title: 'Wide Board',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html': '<h1>Board</h1>',
            'page.json': '{"width": "desktop"}',
          },
        },
      },
      {
        title: 'Seedlings',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html':
              '<form id="add"><input id="what" aria-label="What to track"><button>Add</button></form><ul id="list"></ul><script type="module" src="app.js"></script>',
            'app.js': [
              'const list = document.getElementById("list");',
              'let items = (await penmoss.storage.get()) ?? [];',
              'const draw = () => list.replaceChildren(...items.map((t) => Object.assign(document.createElement("li"), { textContent: t })));',
              'draw();',
              'document.getElementById("add").addEventListener("submit", async (e) => {',
              '  e.preventDefault();',
              '  items = [...items, document.getElementById("what").value];',
              '  await penmoss.storage.set(items);',
              '  draw();',
              '});',
            ].join('\n'),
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

async function openPage(page: Page, title = 'Garden Dashboard') {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(row(page, 'Garden')).toBeVisible({ timeout: 30_000 });
  if ((await row(page, title).count()) === 0) await row(page, 'Garden').click();
  await row(page, title).click();
  await expect(viewer(page).locator('body[data-ready="yes"]')).toHaveCount(1, { timeout: 15_000 });
}

test('a page shows itself alone: no views, no source, its strip under it', async ({ page }) => {
  const errors = collectErrors(page);
  await openPage(page);
  await expect(preview(page).getByRole('heading', { name: 'Harvest' })).toBeVisible();
  await expect(page.getByTestId('plugin-item-views')).toHaveCount(0);
  await expect(viewer(page).locator('.source')).toHaveCount(0);
  await expect(viewer(page).getByTestId('page-file-tab')).toHaveCount(0);
  await expect(viewer(page).getByTestId('page-problems')).toHaveText('Sealed · No Problems');
  // The page fills the viewer, and the viewer the item's column.
  const box = (await page.getByTestId('plugin-item-viewer').boundingBox())!;
  const frame = (await viewer(page).locator('[data-testid="page-frame"]').boundingBox())!;
  expect(frame.width).toBeGreaterThan(box.width - 4);
  expect(errors).toEqual([]);
});

test('a script’s error shows in the strip under the page', async ({ page }) => {
  await openPage(page, 'Broken Counter');
  await expect(preview(page).getByRole('heading', { name: 'Counter' })).toBeVisible();
  await expect(viewer(page).getByTestId('page-problem')).toContainText('notDefined');
});

test('a link in a page asks Open Link? (PEN-332)', async ({ page }) => {
  await openPage(page, 'Seed Links');
  await preview(page).getByRole('link', { name: 'Seed catalogue' }).click();
  const ask = page.getByTestId('plugin-link-dialog');
  await expect(ask.getByRole('heading', { name: 'Open Link?' })).toBeVisible();
  await expect(ask.getByTestId('plugin-link')).toHaveText('https://example.com/seeds');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toBeHidden();
});

test('a desktop-wide page is drawn 1280 px wide and scaled to fit', async ({ page }) => {
  await openPage(page, 'Wide Board');
  await expect
    .poll(() =>
      viewer(page)
        .locator('[data-testid="page-frame"] >> nth=-1')
        .evaluate((el: HTMLIFrameElement) => [el.style.width, el.style.transform]),
    )
    .toEqual(['1280px', expect.stringMatching(/^scale\(0\.\d+\)$/)]);
});

test('a page keeps its own data in the page, across a reload', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(row(page, 'Garden')).toBeVisible({ timeout: 30_000 });
  if ((await row(page, 'Seedlings').count()) === 0) await row(page, 'Garden').click();
  await row(page, 'Seedlings').click();
  const shown = preview(page);
  await shown.getByRole('textbox', { name: 'What to track' }).fill('Tomatoes sown');
  await shown.getByRole('button', { name: 'Add' }).click();
  await expect(shown.getByText('Tomatoes sown')).toBeVisible();
  // Saving its own data doesn't open it again: what was typed next stays (PEN-334).
  await shown.getByRole('textbox', { name: 'What to track' }).fill('Beans next');
  await page.waitForTimeout(1_000);
  await expect(preview(page).getByRole('textbox', { name: 'What to track' })).toHaveValue(
    'Beans next',
  );
  await expect(viewer(page).locator('[data-testid="page-frame"]')).toHaveCount(1);
  // Its data is a file of the page (penmoss-data.json): it is there after a reload.
  await page.reload();
  await expect(preview(page).getByText('Tomatoes sown')).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

// PEN-357: clicking an in-page #anchor link scrolls inside the page instead of navigating away.
test('clicking an in-page #anchor link scrolls instead of blanking the page', async ({ page }) => {
  const errors = collectErrors(page);
  await openPage(page, 'Garden Dashboard');
  const shown = preview(page);
  await expect(shown.getByRole('heading', { name: 'Harvest' })).toBeVisible();
  await shown.getByRole('link', { name: 'Jump to end' }).click();
  await expect(shown.locator('#end')).toBeVisible();
  await expect
    .poll(() =>
      shown.locator('#end').evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return rect.top >= -10 && rect.top < window.innerHeight;
      }),
    )
    .toBe(true);
  await expect(shown.getByRole('heading', { name: 'Harvest' })).toHaveCount(1);
  expect(errors).toEqual([]);
});
