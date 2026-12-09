/**
 * Pages on the Mac and the web (PEN-297 T6): a page's Preview, Side by Side and Source in the
 * bar; its source edited in CodeMirror and the preview following 400 ms later, where it was
 * scrolled; File Actions adding, renaming and deleting files and setting the entry; the strip of
 * the page's errors; a desktop-wide page scaled to fit; and a page keeping its own data in the
 * page.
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
              '<link rel="stylesheet" href="style.css"><h1>Harvest</h1><div style="height:3000px"></div><p id="end">The End</p><script src="app.js"></script>',
            'style.css': 'h1 { color: green; }',
            'app.js': 'document.title = "Garden";',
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

async function openPage(page: Page, width = 1440) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(row(page, 'Garden')).toBeVisible({ timeout: 30_000 });
  if ((await row(page, 'Garden Dashboard').count()) === 0) await row(page, 'Garden').click();
  await row(page, 'Garden Dashboard').click();
  await expect(preview(page).getByRole('heading', { name: 'Harvest' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(viewer(page).locator('body[data-ready="yes"]')).toHaveCount(1);
  // A phone's width once the page is open: its sidebar is out of the way then.
  if (width !== 1440) await page.setViewportSize({ width, height: 844 });
}

/** Types into the open file's editor, at its end. */
async function typeAtEnd(page: Page, text: string) {
  const content = viewer(page).locator('.cm-content');
  await content.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(text);
}

test('Preview, Side by Side and Source; typing in the source changes the preview', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openPage(page);
  const views = page.getByTestId('plugin-item-views');
  await expect(views.getByRole('radio')).toHaveCount(3);
  await expect(views.getByRole('radio', { name: 'Side by Side' })).toBeChecked();
  await expect(viewer(page).locator('.source')).toBeVisible();
  await expect(viewer(page).getByTestId('page-file-tab')).toHaveText([
    'app.js',
    'index.htmlEntry',
    'style.css',
  ]);
  await expect(viewer(page).getByTestId('page-problems')).toHaveText('Sealed · No Problems');

  // The preview follows the source, 400 ms after typing stops, without losing its place.
  await preview(page).locator('#end').scrollIntoViewIfNeeded();
  await viewer(page).getByTestId('page-file-tab').filter({ hasText: 'index.html' }).click();
  await typeAtEnd(page, '<h2>Beans</h2>');
  await expect(preview(page).getByRole('heading', { name: 'Beans' })).toBeVisible();
  await expect
    .poll(() =>
      viewer(page)
        .locator('[data-testid="page-frame"] >> nth=-1')
        .evaluate((frame: HTMLIFrameElement) => frame.contentWindow !== null),
    )
    .toBe(true);
  await expect(preview(page).locator('#end')).toBeInViewport();

  // A script's error shows in the strip under the preview.
  await viewer(page).getByTestId('page-file-tab').filter({ hasText: 'app.js' }).click();
  await typeAtEnd(page, '\nnotDefined();');
  await expect(viewer(page).getByTestId('page-problem')).toContainText('notDefined');

  // Preview alone, then Source alone: the bar says which, the viewer follows.
  await views.getByRole('radio', { name: 'Preview' }).check();
  await expect(viewer(page).locator('.source')).toBeHidden();
  await views.getByRole('radio', { name: 'Source' }).check();
  await expect(viewer(page).locator('.preview')).toBeHidden();
  await expect(viewer(page).locator('.source')).toBeVisible();
  // The page's own error is the page's, not the app's.
  expect(errors.filter((each) => !each.includes('notDefined'))).toEqual([]);
});

test('File Actions add, rename and delete a file, and set the page’s entry', async ({ page }) => {
  const errors = collectErrors(page);
  await openPage(page);
  const frame = viewer(page);
  await frame.getByTestId('page-file-actions').click();
  await frame.getByTestId('page-new-file').click();
  const dialog = frame.getByTestId('page-new-file-dialog');
  await dialog.getByRole('textbox', { name: 'Name' }).fill('../escape.js');
  await dialog.getByRole('button', { name: 'Create File' }).click();
  await expect(dialog.getByRole('alert')).toContainText('can be empty or start with a dot');
  await dialog.getByRole('textbox', { name: 'Name' }).fill('about.html');
  await dialog.getByRole('button', { name: 'Create File' }).click();
  await expect(
    frame.getByTestId('page-file-tab').filter({ hasText: 'about.html' }),
  ).toHaveAttribute('aria-selected', 'true');
  await typeAtEnd(page, '<h1>About the Garden</h1>');

  // Open With This File: page.json names it, and the preview opens with it.
  await frame.getByTestId('page-file-actions').click();
  await frame.getByTestId('page-set-entry').click();
  await expect(preview(page).getByRole('heading', { name: 'About the Garden' })).toBeVisible();
  await expect(frame.getByTestId('page-file-tab').filter({ hasText: 'about.html' })).toContainText(
    'Entry',
  );

  await frame.getByTestId('page-file-actions').click();
  await frame.getByTestId('page-rename-file').click();
  const rename = frame.getByTestId('page-rename-dialog');
  await rename.getByRole('textbox', { name: 'Name' }).fill('garden.html');
  await rename.getByRole('button', { name: 'Rename' }).click();
  await expect(frame.getByTestId('page-file-tab').filter({ hasText: 'garden.html' })).toContainText(
    'Entry',
  );

  await frame.getByTestId('page-file-tab').filter({ hasText: 'style.css' }).click();
  await frame.getByTestId('page-file-actions').click();
  await frame.getByTestId('page-delete-file').click();
  const confirm = frame.getByTestId('page-delete-dialog');
  await expect(confirm).toContainText('Delete style.css?');
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(frame.getByTestId('page-file-tab').filter({ hasText: 'style.css' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a desktop-wide page is drawn 1280 px wide and scaled to fit', async ({ page }) => {
  await openPage(page);
  const frame = viewer(page);
  await frame.getByTestId('page-file-actions').click();
  await frame.getByTestId('page-new-file').click();
  const dialog = frame.getByTestId('page-new-file-dialog');
  await dialog.getByRole('textbox', { name: 'Name' }).fill('page.json');
  await dialog.getByRole('button', { name: 'Create File' }).click();
  await typeAtEnd(page, '{"width": "desktop"');
  await expect
    .poll(() =>
      frame
        .locator('[data-testid="page-frame"] >> nth=-1')
        .evaluate((el: HTMLIFrameElement) => [el.style.width, el.style.transform]),
    )
    .toEqual(['1280px', expect.stringMatching(/^scale\(0\.\d+\)$/)]);
});

test('on a phone, Preview and Source are a toggle, and a file is picked from a list', async ({
  page,
}) => {
  await openPage(page, 390);
  const views = page.getByTestId('plugin-item-views');
  await expect(views.locator('label')).toHaveText(['Preview', 'Source']);
  await expect(views.getByRole('radio', { name: 'Preview' })).toBeChecked();
  await views.getByRole('radio', { name: 'Source' }).check();
  await expect(viewer(page).getByTestId('page-file-picker')).toBeVisible();
  await viewer(page).getByTestId('page-file-picker').selectOption('style.css');
  await expect(viewer(page).locator('.cm-content')).toContainText('color: green');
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
  // Its data is a file of the page (penmoss-data.json): it is there after a reload.
  await page.reload();
  await expect(preview(page).getByText('Tomatoes sown')).toBeVisible({ timeout: 30_000 });
  await expect(viewer(page).getByTestId('page-file-tab')).not.toContainText(['penmoss-data.json']);
  expect(errors).toEqual([]);
});
